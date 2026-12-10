// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {BaseTest} from "./Base.t.sol";
import {PharoShopSponsor} from "../src/PharoShopSponsor.sol";
import {Call, IPharosPayer, PaymentContext} from "../src/interfaces/IPharosPayer.sol";

/// @notice One allowed and at least one refused test for each of the 12 willPay rules, in order.
contract WillPayRulesTest is BaseTest {
    function setUp() public override {
        super.setUp();
        _activate(customerA, customerAKey, shopA);
    }

    // ---------------------------------------------------------------------------------------------
    // Interface: the registry and the node rely on these exact values.
    // ---------------------------------------------------------------------------------------------

    function test_interface_willPaySelectorIs0x1e0cf379() public pure {
        assertEq(IPharosPayer.willPay.selector, bytes4(0x1e0cf379));
        assertEq(type(IPharosPayer).interfaceId, bytes4(0x1e0cf379));
    }

    function test_interface_erc165ProbesAnswerAsTheRegistryRequires() public view {
        assertTrue(sponsor.supportsInterface(0x01ffc9a7), "ERC-165 itself");
        assertFalse(sponsor.supportsInterface(0xffffffff), "0xffffffff must be false");
        assertTrue(sponsor.supportsInterface(0x1e0cf379), "willPay");
        assertFalse(sponsor.supportsInterface(0x12345678), "anything else");
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 1: only the transaction's own sender can ask.
    // ---------------------------------------------------------------------------------------------

    function test_rule1_allowed_senderAsksForItself() public {
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule1_refused_someoneElseAsksOnSendersBehalf() public {
        // C calls willPay directly with a context claiming to be A, to burn A's quota.
        _expectRefused(strangerC, _payCtx(customerA, shopA), PharoShopSponsor.NotSender.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 2: same chain.
    // ---------------------------------------------------------------------------------------------

    function test_rule2_allowed_thisChain() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        assertEq(ctx.chainId, block.chainid);
        _expectApproved(ctx);
    }

    function test_rule2_refused_otherChain() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.chainId = block.chainid + 1;
        _expectRefused(ctx, PharoShopSponsor.WrongChain.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 3: exactly one call.
    // ---------------------------------------------------------------------------------------------

    function test_rule3_allowed_oneCall() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        assertEq(ctx.calls.length, 1);
        _expectApproved(ctx);
    }

    function test_rule3_refused_noCalls() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls = new Call[](0);
        _expectRefused(ctx, PharoShopSponsor.NotSingleCall.selector);
    }

    function test_rule3_refused_twoCalls() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        Call[] memory calls = new Call[](2);
        calls[0] = ctx.calls[0];
        calls[1] = ctx.calls[0];
        ctx.calls = calls;
        _expectRefused(ctx, PharoShopSponsor.NotSingleCall.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 4: the call goes to this contract.
    // ---------------------------------------------------------------------------------------------

    function test_rule4_allowed_targetIsSponsor() public {
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule4_refused_targetIsUsdcTransfer() public {
        // A names our sponsor as payer but calls USDC.transfer directly (boundary: call isolation).
        bytes memory data = abi.encodeWithSignature("transfer(address,uint256)", strangerC, 1e6);
        PaymentContext memory ctx = _ctx(customerA, address(usdc), 0, data, _pass(shopA, customerA));
        _expectRefused(ctx, PharoShopSponsor.TargetNotAllowed.selector);
    }

    function test_rule4_refused_sameCallDataOtherTarget() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls[0].to = makeAddr("lookalike");
        _expectRefused(ctx, PharoShopSponsor.TargetNotAllowed.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 5: no native coin moves.
    // ---------------------------------------------------------------------------------------------

    function test_rule5_allowed_zeroValue() public {
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule5_refused_nonzeroValue() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls[0].value = 1;
        _expectRefused(ctx, PharoShopSponsor.ValueNotAllowed.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 6: only `activate` (before activation) or `pay` (after), with well-formed call data.
    // ---------------------------------------------------------------------------------------------

    function test_rule6_allowed_activateBeforeActivation() public {
        _expectApproved(_activateCtx(customerB, shopA));
    }

    function test_rule6_allowed_payAfterActivation() public {
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule6_refused_otherSponsorFunction() public {
        // A tries to get the operator's own function sponsored.
        bytes memory data = abi.encodeCall(PharoShopSponsor.setShopPaused, (shopA, true));
        PaymentContext memory ctx = _ctx(customerA, address(sponsor), 0, data, _pass(shopA, customerA));
        _expectRefused(ctx, PharoShopSponsor.SelectorNotAllowed.selector);
    }

    function test_rule6_refused_emptyCallData() public {
        PaymentContext memory ctx = _ctx(customerA, address(sponsor), 0, "", _pass(shopA, customerA));
        _expectRefused(ctx, PharoShopSponsor.SelectorNotAllowed.selector);
    }

    function test_rule6_refused_activateTwice() public {
        _expectRefused(_activateCtx(customerA, shopA), PharoShopSponsor.AlreadyActivated.selector);
    }

    function test_rule6_refused_payBeforeActivation() public {
        _expectRefused(_payCtx(customerB, shopA), PharoShopSponsor.NotActivated.selector);
    }

    function test_rule6_refused_extraBytesAfterPay() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls[0].data = abi.encodePacked(ctx.calls[0].data, bytes32(0));
        _expectRefused(ctx, PharoShopSponsor.MalformedCall.selector);
    }

    function test_rule6_refused_shortPay() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls[0].data = abi.encodeWithSelector(PharoShopSponsor.pay.selector, shopA);
        _expectRefused(ctx, PharoShopSponsor.MalformedCall.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 7: the shop exists and is open.
    // ---------------------------------------------------------------------------------------------

    function test_rule7_allowed_openShop() public {
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule7_refused_unknownShop() public {
        _expectRefused(_activateCtx(customerA, 99), PharoShopSponsor.UnknownShop.selector);
    }

    function test_rule7_refused_pausedShop_thenAllowedWhenReopened() public {
        vm.prank(operator);
        sponsor.setShopPaused(shopA, true);
        _expectRefused(_payCtx(customerA, shopA), PharoShopSponsor.ShopPaused.selector);

        vm.prank(operator);
        sponsor.setShopPaused(shopA, false);
        _expectApproved(_payCtx(customerA, shopA));
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 8: a valid pass from this shop, for this sender, not revoked (identity through payerData).
    // ---------------------------------------------------------------------------------------------

    function test_rule8_allowed_ownPass() public {
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule8_allowed_passOnItsLastSecond() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = _pass(shopA, customerA, uint64(block.timestamp), operatorKey);
        _expectApproved(ctx);
    }

    function test_rule8_refused_strangerPresentsCustomerAsPass() public {
        // Boundary: identity. C activates with A's pass in payerData.
        PaymentContext memory ctx = _activateCtx(strangerC, shopA);
        ctx.payerData = _pass(shopA, customerA);
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    function test_rule8_refused_noPass() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = "";
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    function test_rule8_refused_passForAnotherShop() public {
        // A holds a Shop B pass and tries to use it for a Shop A payment.
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = _pass(shopB, customerA);
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    function test_rule8_refused_passSignedBySomeoneElse() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = _pass(shopA, customerA, validUntil, customerAKey); // A signs its own pass
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    function test_rule8_refused_expiredPass() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = _pass(shopA, customerA, uint64(block.timestamp - 1), operatorKey);
        _expectRefused(ctx, PharoShopSponsor.VoucherExpired.selector);
    }

    function test_rule8_refused_tamperedValidUntil() public {
        // Change validUntil after signing: the signature no longer matches.
        bytes memory payerData = _pass(shopA, customerA);
        (uint256 id,, bytes memory sig) = abi.decode(payerData, (uint256, uint64, bytes));
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = abi.encode(id, validUntil + 1, sig);
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    function test_rule8_refused_truncatedPass() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        bytes memory full = ctx.payerData;
        bytes memory cut = new bytes(full.length - 1);
        for (uint256 i; i < cut.length; ++i) {
            cut[i] = full[i];
        }
        ctx.payerData = cut;
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    function test_rule8_refused_revokedCustomer_thenAllowedWhenRestored() public {
        vm.prank(operator);
        sponsor.setCustomerRevoked(shopA, customerA, true);
        _expectRefused(_payCtx(customerA, shopA), PharoShopSponsor.CustomerRevoked.selector);

        vm.prank(operator);
        sponsor.setCustomerRevoked(shopA, customerA, false);
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule8_refused_oldPassAfterSignerRotation() public {
        (address newSigner, uint256 newKey) = makeAddrAndKey("newSigner");
        vm.prank(operator);
        sponsor.rotateSigner(shopA, newSigner);

        _expectRefused(_payCtx(customerA, shopA), PharoShopSponsor.BadVoucher.selector);

        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = _pass(shopA, customerA, validUntil, newKey);
        _expectApproved(ctx);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 9: gas limit within the cap.
    // ---------------------------------------------------------------------------------------------

    function test_rule9_allowed_gasLimitAtCap() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.gasLimit = GAS_CAP;
        _expectApproved(ctx);
    }

    function test_rule9_refused_gasLimitAboveCap() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.gasLimit = GAS_CAP + 1;
        _expectRefused(ctx, PharoShopSponsor.GasLimitTooHigh.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 10: fee within the cap.
    // ---------------------------------------------------------------------------------------------

    function test_rule10_allowed_feeAtCap() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.maxFeePerGas = FEE_CAP;
        _expectApproved(ctx);
    }

    function test_rule10_refused_feeAboveCap() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.maxFeePerGas = FEE_CAP + 1;
        _expectRefused(ctx, PharoShopSponsor.FeeTooHigh.selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 11: customer has actions left today at this shop.
    // ---------------------------------------------------------------------------------------------

    function test_rule11_allowed_upToTheLimit_refusedAfter() public {
        // A's activation already used 1 of 5 today.
        for (uint256 i; i < DAILY_LIMIT - 1; ++i) {
            _expectApproved(_payCtx(customerA, shopA));
        }
        (,, uint256 used, uint256 left) = sponsor.customerStatus(shopA, customerA);
        assertEq(used, DAILY_LIMIT);
        assertEq(left, 0);
        _expectRefused(_payCtx(customerA, shopA), PharoShopSponsor.DailyLimitReached.selector);
    }

    function test_rule11_allowed_againTheNextDay() public {
        for (uint256 i; i < DAILY_LIMIT - 1; ++i) {
            _expectApproved(_payCtx(customerA, shopA));
        }
        _expectRefused(_payCtx(customerA, shopA), PharoShopSponsor.DailyLimitReached.selector);
        vm.warp((block.timestamp / 1 days + 1) * 1 days); // midnight UTC
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule11_customerLimitsAreSeparate() public {
        // A uses up its quota; B's quota at the same shop is untouched (the Account B control).
        for (uint256 i; i < DAILY_LIMIT - 1; ++i) {
            _expectApproved(_payCtx(customerA, shopA));
        }
        _expectRefused(_payCtx(customerA, shopA), PharoShopSponsor.DailyLimitReached.selector);
        _activate(customerB, customerBKey, shopA);
        _expectApproved(_payCtx(customerB, shopA));
    }

    // ---------------------------------------------------------------------------------------------
    // Rule 12: the shop's daily budget covers the worst case.
    // ---------------------------------------------------------------------------------------------

    function test_rule12_allowed_exactlyFillsBudget_refusedOneWeiOver() public {
        (, uint256 spent, uint256 left) = sponsor.shopBudget(shopA);
        assertEq(spent, uint256(GAS) * FEE_CAP); // A's activation

        // Make the next tx reserve exactly what is left: gasLimit × fee == left.
        vm.prank(operator);
        sponsor.setLimits(shopA, uint128(spent + uint256(GAS) * FEE_CAP), 50);
        (,, left) = sponsor.shopBudget(shopA);
        assertEq(left, uint256(GAS) * FEE_CAP);
        _expectApproved(_payCtx(customerA, shopA));

        (,, left) = sponsor.shopBudget(shopA);
        assertEq(left, 0);
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.gasLimit = 1;
        ctx.maxFeePerGas = 1; // 1 wei of cost
        _expectRefused(ctx, PharoShopSponsor.ShopBudgetExhausted.selector);
    }

    function test_rule12_shopIsolation_exhaustedShopBDoesNotAffectShopA() public {
        // Boundary: shop isolation. Shop B's budget fits 3 txs; A activates there and pays twice.
        _activate(customerA, customerAKey, shopB);
        _expectApproved(_payCtx(customerA, shopB));
        _expectApproved(_payCtx(customerA, shopB));
        (,, uint256 leftB) = sponsor.shopBudget(shopB);
        assertEq(leftB, 0);
        _expectRefused(_payCtx(customerA, shopB), PharoShopSponsor.ShopBudgetExhausted.selector);

        (, uint256 spentABefore,) = sponsor.shopBudget(shopA);
        assertEq(spentABefore, uint256(GAS) * FEE_CAP, "only A's activation at shop A");
        _expectApproved(_payCtx(customerA, shopA));
    }

    function test_rule12_budgetResetsTheNextDay() public {
        _activate(customerA, customerAKey, shopB);
        _expectApproved(_payCtx(customerA, shopB));
        _expectApproved(_payCtx(customerA, shopB));
        _expectRefused(_payCtx(customerA, shopB), PharoShopSponsor.ShopBudgetExhausted.selector);
        vm.warp(block.timestamp + 1 days);
        _expectApproved(_payCtx(customerA, shopB));
    }

    // ---------------------------------------------------------------------------------------------
    // What approval writes
    // ---------------------------------------------------------------------------------------------

    function test_approval_reservesWorstCaseAndEmitsSponsored() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        (, uint256 spentBefore,) = sponsor.shopBudget(shopA);
        (,, uint256 usedBefore,) = sponsor.customerStatus(shopA, customerA);

        vm.expectEmit(address(sponsor));
        emit PharoShopSponsor.Sponsored(shopA, customerA, ctx.nonce, uint256(GAS) * FEE_CAP);
        vm.prank(customerA);
        assertTrue(sponsor.willPay(ctx));

        (, uint256 spentAfter,) = sponsor.shopBudget(shopA);
        (,, uint256 usedAfter,) = sponsor.customerStatus(shopA, customerA);
        assertEq(spentAfter - spentBefore, uint256(GAS) * FEE_CAP);
        assertEq(usedAfter - usedBefore, 1);
    }

    function test_approval_quotaStaysUsedWhenTheBodyReverts() public {
        // willPay approves a pay of more USDC than A has: the body reverts, but the reservation stays
        // (on Pharos the vault really pays for the failed tx).
        PaymentContext memory ctx = _ctx(
            customerA, address(sponsor), 0, _payData(shopA, 10_000e6, bytes32(0)), _pass(shopA, customerA)
        );
        vm.prank(customerA);
        assertTrue(sponsor.willPay(ctx));
        (,, uint256 used,) = sponsor.customerStatus(shopA, customerA);

        vm.prank(customerA);
        vm.expectRevert();
        sponsor.pay(shopA, 10_000e6, bytes32(0));

        (,, uint256 usedAfter,) = sponsor.customerStatus(shopA, customerA);
        assertEq(usedAfter, used, "quota is not given back");
    }

    function test_preview_returnsShopAndReservation() public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        vm.prank(customerA);
        (bool ok, bytes4 reason, uint256 shopId, uint256 reserved) = sponsor.checkPayment(ctx);
        assertTrue(ok);
        assertEq(reason, bytes4(0));
        assertEq(shopId, shopA);
        assertEq(reserved, uint256(GAS) * FEE_CAP);
    }
}
