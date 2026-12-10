// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {BaseTest} from "./Base.t.sol";
import {PharoShopSponsor} from "../src/PharoShopSponsor.sol";
import {Call, PaymentContext} from "../src/interfaces/IPharosPayer.sol";

/// @notice Drives random sponsored requests at both shops and keeps its own tally ("ghost") of what
/// each approval should have reserved, per shop and per customer, per day.
contract SponsorHandler is Test {
    PharoShopSponsor internal immutable sponsor;
    uint256 internal immutable signerKey;
    address internal immutable customerA;
    address internal immutable customerB;
    address internal immutable strangerC;
    uint256 internal immutable shopA;
    uint256 internal immutable shopB;
    uint64 internal immutable gasCap;

    mapping(uint256 shopId => mapping(uint256 day => uint256)) public ghostReserved;
    mapping(uint256 shopId => mapping(address customer => mapping(uint256 day => uint256))) public ghostUsed;
    uint256 public approvals;
    uint256 public strangerApprovals;
    uint256 public crossShopApprovals;
    uint256 public overCapApprovals;

    constructor(
        PharoShopSponsor sponsor_,
        uint256 signerKey_,
        address[3] memory people,
        uint256[2] memory shops,
        uint64 gasCap_
    ) {
        sponsor = sponsor_;
        signerKey = signerKey_;
        (customerA, customerB, strangerC) = (people[0], people[1], people[2]);
        (shopA, shopB) = (shops[0], shops[1]);
        gasCap = gasCap_;
    }

    // ---------------------------------------------------------------------------------------------
    // Actions the fuzzer picks from
    // ---------------------------------------------------------------------------------------------

    /// A or B asks for a sponsored pay or activate at a random shop with a random gas limit and fee.
    function customerRequest(uint256 who, uint256 shop, bool wantActivate, uint64 gasLimit, uint256 fee)
        external
    {
        address customer = who % 2 == 0 ? customerA : customerB;
        uint256 shopId = shop % 2 == 0 ? shopA : shopB;
        gasLimit = uint64(bound(gasLimit, 0, uint256(gasCap) * 2));
        fee = bound(fee, 0, 2 gwei);

        PaymentContext memory ctx = _ctx(customer, shopId, wantActivate, _pass(shopId, customer));
        ctx.gasLimit = gasLimit;
        ctx.maxFeePerGas = fee;

        vm.prank(customer);
        if (!sponsor.willPay(ctx)) return;
        approvals++;
        if (gasLimit > gasCap || fee > 1 gwei) overCapApprovals++;
        ghostReserved[shopId][_today()] += uint256(gasLimit) * fee;
        ghostUsed[shopId][customer][_today()] += 1;

        // Run the body as the node would. Activation uses allowance 0 so no permit is needed.
        vm.prank(customer);
        if (wantActivate) sponsor.activate(shopId, 0, 0, 0, bytes32(0), bytes32(0));
    }

    /// C presents A's pass at a random shop.
    function strangerUsesAsPass(uint256 shop, bool wantActivate) external {
        uint256 shopId = shop % 2 == 0 ? shopA : shopB;
        PaymentContext memory ctx = _ctx(strangerC, shopId, wantActivate, _pass(shopId, customerA));
        vm.prank(strangerC);
        if (sponsor.willPay(ctx)) strangerApprovals++;
    }

    /// A or B uses a pass from one shop to get sponsored at the other.
    function crossShopPass(uint256 who, uint256 shop, bool wantActivate) external {
        address customer = who % 2 == 0 ? customerA : customerB;
        (uint256 target, uint256 other) = shop % 2 == 0 ? (shopA, shopB) : (shopB, shopA);
        PaymentContext memory ctx = _ctx(customer, target, wantActivate, _pass(other, customer));
        vm.prank(customer);
        if (sponsor.willPay(ctx)) crossShopApprovals++;
    }

    /// Time passes (up to 36 hours), sometimes crossing midnight.
    function warp(uint256 secondsLater) external {
        vm.warp(block.timestamp + bound(secondsLater, 0, 36 hours));
    }

    // ---------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------

    function _today() internal view returns (uint256) {
        return block.timestamp / 1 days;
    }

    function _pass(uint256 shopId, address customer) internal view returns (bytes memory) {
        uint64 until = uint64(block.timestamp + 1 days);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, sponsor.passDigest(shopId, customer, until));
        return abi.encode(shopId, until, abi.encodePacked(r, s, v));
    }

    function _ctx(address sender, uint256 shopId, bool wantActivate, bytes memory payerData)
        internal
        view
        returns (PaymentContext memory ctx)
    {
        bytes memory data = wantActivate
            ? abi.encodeCall(PharoShopSponsor.activate, (shopId, 0, 0, 0, bytes32(0), bytes32(0)))
            : abi.encodeCall(PharoShopSponsor.pay, (shopId, 1e6, bytes32(0)));
        Call[] memory calls = new Call[](1);
        calls[0] = Call({to: address(sponsor), value: 0, data: data});
        ctx = PaymentContext({
            chainId: block.chainid,
            sender: sender,
            nonce: 0,
            gasLimit: 200_000,
            maxFeePerGas: 1 gwei,
            maxPriorityFeePerGas: 0,
            calls: calls,
            payerData: payerData
        });
    }
}

/// @notice Properties that must hold after any sequence of the handler's actions.
contract WillPayInvariantTest is BaseTest {
    SponsorHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new SponsorHandler(
            sponsor, operatorKey, [customerA, customerB, strangerC], [shopA, shopB], GAS_CAP
        );
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](4);
        selectors[0] = SponsorHandler.customerRequest.selector;
        selectors[1] = SponsorHandler.strangerUsesAsPass.selector;
        selectors[2] = SponsorHandler.crossShopPass.selector;
        selectors[3] = SponsorHandler.warp.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    /// A shop never reserves more than its daily budget.
    function invariant_shopNeverOverspendsItsBudget() public view {
        for (uint256 i; i < 2; ++i) {
            uint256 shopId = i == 0 ? shopA : shopB;
            (uint256 daily, uint256 spent,) = sponsor.shopBudget(shopId);
            assertLe(spent, daily);
        }
    }

    /// Each shop's spending is exactly the sum of approvals made for that shop: one shop's requests
    /// never land on another shop's budget.
    function invariant_shopSpendsOnlyItsOwnBudget() public view {
        uint256 today = block.timestamp / 1 days;
        for (uint256 i; i < 2; ++i) {
            uint256 shopId = i == 0 ? shopA : shopB;
            (, uint256 spent,) = sponsor.shopBudget(shopId);
            assertEq(spent, handler.ghostReserved(shopId, today));
        }
    }

    /// Each customer's daily count at each shop matches its own approvals and never passes the limit.
    function invariant_customerCountsMatchAndStayUnderLimit() public view {
        uint256 today = block.timestamp / 1 days;
        address[2] memory customers = [customerA, customerB];
        for (uint256 i; i < 2; ++i) {
            uint256 shopId = i == 0 ? shopA : shopB;
            for (uint256 j; j < 2; ++j) {
                (,, uint256 used,) = sponsor.customerStatus(shopId, customers[j]);
                assertEq(used, handler.ghostUsed(shopId, customers[j], today));
                assertLe(used, DAILY_LIMIT);
            }
            (,, uint256 strangerUsed,) = sponsor.customerStatus(shopId, strangerC);
            assertEq(strangerUsed, 0, "C never uses quota");
        }
    }

    /// C is never sponsored with A's pass, a pass never works at another shop, and caps always hold.
    function invariant_neverApprovesWhatItMustNot() public view {
        assertEq(handler.strangerApprovals(), 0, "stranger approved");
        assertEq(handler.crossShopApprovals(), 0, "cross-shop pass approved");
        assertEq(handler.overCapApprovals(), 0, "over-cap request approved");
    }

    /// The sponsor never holds customers' USDC: payments go straight to the shop.
    function invariant_sponsorHoldsNoUsdc() public view {
        assertEq(usdc.balanceOf(address(sponsor)), 0);
    }
}
