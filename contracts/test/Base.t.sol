// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PharoShopSponsor} from "../src/PharoShopSponsor.sol";
import {Call, ISponsorRegistry, PaymentContext} from "../src/interfaces/IPharosPayer.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockSponsorRegistry} from "./mocks/MockSponsorRegistry.sol";

/// @notice Shared setup. Mirrors the real test roles: the operator owns Shop A and Shop B and signs
/// passes; customer A and control customer B hold passes; stranger C never gets one.
/// A sponsored transaction is simulated by calling `willPay` as the customer (what the node does),
/// then calling the body function as the customer.
abstract contract BaseTest is Test {
    uint64 internal constant GAS_CAP = 300_000;
    uint256 internal constant FEE_CAP = 1 gwei;
    uint64 internal constant GAS = 200_000; // a normal sponsored tx in these tests
    uint32 internal constant DAILY_LIMIT = 5;
    uint128 internal constant SHOP_A_BUDGET = 0.01 ether; // 50 txs at 200k gas × 1 gwei
    uint128 internal constant SHOP_B_BUDGET = 0.0006 ether; // 3 txs at 200k gas × 1 gwei
    uint256 internal constant START = 1_800_000_000; // a fixed "now" (Jan 2027)

    MockUSDC internal usdc;
    MockSponsorRegistry internal registry;
    PharoShopSponsor internal sponsor;

    address internal operator;
    uint256 internal operatorKey;
    address internal customerA;
    uint256 internal customerAKey;
    address internal customerB;
    uint256 internal customerBKey;
    address internal strangerC;
    uint256 internal strangerCKey;
    address internal payoutA = makeAddr("payoutA");
    address internal payoutB = makeAddr("payoutB");

    uint256 internal shopA;
    uint256 internal shopB;
    uint64 internal validUntil;

    function setUp() public virtual {
        vm.warp(START);
        (operator, operatorKey) = makeAddrAndKey("operator");
        (customerA, customerAKey) = makeAddrAndKey("customerA");
        (customerB, customerBKey) = makeAddrAndKey("customerB");
        (strangerC, strangerCKey) = makeAddrAndKey("strangerC");
        validUntil = uint64(START + 30 days);

        usdc = new MockUSDC();
        registry = new MockSponsorRegistry();
        sponsor = new PharoShopSponsor(
            IERC20(address(usdc)), ISponsorRegistry(address(registry)), GAS_CAP, FEE_CAP, operator
        );

        vm.startPrank(operator);
        shopA = sponsor.registerShop("Mama Tunde Provisions", payoutA, address(0), SHOP_A_BUDGET, DAILY_LIMIT);
        shopB = sponsor.registerShop("Ikeja Phone Repairs", payoutB, address(0), SHOP_B_BUDGET, DAILY_LIMIT);
        vm.stopPrank();

        usdc.mint(customerA, 1_000e6);
        usdc.mint(customerB, 1_000e6);
        usdc.mint(strangerC, 1_000e6);
    }

    // ---------------------------------------------------------------------------------------------
    // Passes (payerData)
    // ---------------------------------------------------------------------------------------------

    function _pass(uint256 shopId, address customer, uint64 until, uint256 signerKey)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, sponsor.passDigest(shopId, customer, until));
        return abi.encode(shopId, until, abi.encodePacked(r, s, v));
    }

    function _pass(uint256 shopId, address customer) internal view returns (bytes memory) {
        return _pass(shopId, customer, validUntil, operatorKey);
    }

    // ---------------------------------------------------------------------------------------------
    // Call data and payment contexts
    // ---------------------------------------------------------------------------------------------

    function _activateData(uint256 shopId) internal pure returns (bytes memory) {
        // Values only matter when the body runs; `_activate` builds a real permit.
        return abi.encodeCall(PharoShopSponsor.activate, (shopId, 0, 0, 0, bytes32(0), bytes32(0)));
    }

    function _payData(uint256 shopId, uint256 amount, bytes32 orderId) internal pure returns (bytes memory) {
        return abi.encodeCall(PharoShopSponsor.pay, (shopId, amount, orderId));
    }

    function _ctx(address sender, address target, uint256 value, bytes memory data, bytes memory payerData)
        internal
        view
        returns (PaymentContext memory ctx)
    {
        Call[] memory calls = new Call[](1);
        calls[0] = Call({to: target, value: value, data: data});
        ctx = PaymentContext({
            chainId: block.chainid,
            sender: sender,
            nonce: uint64(vm.getNonce(sender)),
            gasLimit: GAS,
            maxFeePerGas: FEE_CAP,
            maxPriorityFeePerGas: 0,
            calls: calls,
            payerData: payerData
        });
    }

    /// A valid sponsored `pay` request from `customer` at `shopId`.
    function _payCtx(address customer, uint256 shopId) internal view returns (PaymentContext memory) {
        return _ctx(customer, address(sponsor), 0, _payData(shopId, 1e6, bytes32(0)), _pass(shopId, customer));
    }

    /// A valid sponsored `activate` request from `customer` at `shopId`.
    function _activateCtx(address customer, uint256 shopId) internal view returns (PaymentContext memory) {
        return _ctx(customer, address(sponsor), 0, _activateData(shopId), _pass(shopId, customer));
    }

    // ---------------------------------------------------------------------------------------------
    // Sponsored flows
    // ---------------------------------------------------------------------------------------------

    /// Customer activates at a shop through a sponsored tx: willPay approves, then `activate` runs.
    function _activate(address customer, uint256 customerKey, uint256 shopId) internal {
        PaymentContext memory ctx = _activateCtx(customer, shopId);
        vm.prank(customer);
        assertTrue(sponsor.willPay(ctx), "activate should be sponsored");
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(customerKey, customer, 500e6, START + 1 days);
        vm.prank(customer);
        sponsor.activate(shopId, 500e6, START + 1 days, v, r, s);
    }

    function _permitSig(uint256 key, address holder, uint256 value, uint256 deadline)
        internal
        view
        returns (uint8, bytes32, bytes32)
    {
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"
                ),
                holder,
                address(sponsor),
                value,
                usdc.nonces(holder),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), structHash));
        return vm.sign(key, digest);
    }

    // ---------------------------------------------------------------------------------------------
    // Assertions
    // ---------------------------------------------------------------------------------------------

    /// willPay approves, and the preview agrees.
    function _expectApproved(PaymentContext memory ctx) internal {
        vm.prank(ctx.sender);
        (bool ok, bytes4 reason,,) = sponsor.checkPayment(ctx);
        assertTrue(ok, "preview should approve");
        assertEq(reason, bytes4(0));
        vm.prank(ctx.sender);
        assertTrue(sponsor.willPay(ctx), "willPay should approve");
    }

    /// willPay refuses with `expected` as caller `caller`, and writes nothing.
    function _expectRefused(address caller, PaymentContext memory ctx, bytes4 expected) internal {
        vm.prank(caller);
        (bool ok, bytes4 reason,,) = sponsor.checkPayment(ctx);
        assertFalse(ok, "preview should refuse");
        assertEq(reason, expected, "wrong refusal reason");

        uint256 shopId = _shopIdOf(ctx);
        (,, uint256 usedBefore,) = sponsor.customerStatus(shopId, ctx.sender);
        (, uint256 spentBefore,) = sponsor.shopBudget(shopId);

        vm.recordLogs();
        vm.prank(caller);
        assertFalse(sponsor.willPay(ctx), "willPay should refuse");
        assertEq(vm.getRecordedLogs().length, 0, "a refusal must not emit Sponsored");

        (,, uint256 usedAfter,) = sponsor.customerStatus(shopId, ctx.sender);
        (, uint256 spentAfter,) = sponsor.shopBudget(shopId);
        assertEq(usedAfter, usedBefore, "refusal must not use customer quota");
        assertEq(spentAfter, spentBefore, "refusal must not use shop budget");
    }

    function _expectRefused(PaymentContext memory ctx, bytes4 expected) internal {
        _expectRefused(ctx.sender, ctx, expected);
    }

    /// The shop id the call names, or shop A if the call data is too short to have one.
    function _shopIdOf(PaymentContext memory ctx) internal view returns (uint256) {
        if (ctx.calls.length == 0 || ctx.calls[0].data.length < 36) return shopA;
        bytes memory d = ctx.calls[0].data;
        uint256 id;
        assembly {
            id := mload(add(d, 36))
        }
        return id;
    }
}
