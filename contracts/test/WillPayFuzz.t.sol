// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {BaseTest} from "./Base.t.sol";
import {PharoShopSponsor} from "../src/PharoShopSponsor.sol";
import {PaymentContext} from "../src/interfaces/IPharosPayer.sol";

/// @notice Random inputs against every limit. Each test states the exact line between yes and no.
contract WillPayFuzzTest is BaseTest {
    function setUp() public override {
        super.setUp();
        _activate(customerA, customerAKey, shopA);
        // A big budget and limit, so only the rule under test can say no.
        vm.prank(operator);
        sponsor.setLimits(shopA, type(uint128).max, type(uint32).max);
    }

    /// Rule 9: approved exactly when gasLimit <= cap.
    function testFuzz_gasLimitCap(uint64 gasLimit) public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.gasLimit = gasLimit;
        if (gasLimit <= GAS_CAP) _expectApproved(ctx);
        else _expectRefused(ctx, PharoShopSponsor.GasLimitTooHigh.selector);
    }

    /// Rule 10: approved exactly when maxFeePerGas <= cap.
    function testFuzz_feeCap(uint256 fee) public {
        fee = bound(fee, 0, type(uint128).max);
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.maxFeePerGas = fee;
        if (fee <= FEE_CAP) _expectApproved(ctx);
        else _expectRefused(ctx, PharoShopSponsor.FeeTooHigh.selector);
    }

    /// Rule 11: with limit L, exactly L sponsored actions per day (activation counts as one).
    function testFuzz_dailyLimit(uint32 limit, uint8 attempts) public {
        limit = uint32(bound(limit, 1, 30));
        vm.prank(operator);
        sponsor.setLimits(shopA, type(uint128).max, limit);

        uint256 approved = 1; // A's activation in setUp
        for (uint256 i; i < attempts; ++i) {
            PaymentContext memory ctx = _payCtx(customerA, shopA);
            vm.prank(customerA);
            if (sponsor.willPay(ctx)) approved++;
        }
        uint256 tries = uint256(attempts) + 1;
        uint256 expected = tries < limit ? tries : limit;
        assertEq(approved, expected);
        (,, uint256 used,) = sponsor.customerStatus(shopA, customerA);
        assertEq(used, expected);
    }

    /// Rule 12: a run of random gas limits never reserves more than the budget, and a request is
    /// refused only when it would not fit.
    function testFuzz_budgetNeverExceeded(uint128 budget, uint64[12] calldata gasLimits) public {
        budget = uint128(bound(budget, 0, uint256(GAS_CAP) * FEE_CAP * 8));
        vm.prank(operator);
        sponsor.setLimits(shopA, budget, type(uint32).max);
        (, uint256 spent,) = sponsor.shopBudget(shopA); // A's activation today, may already exceed

        for (uint256 i; i < gasLimits.length; ++i) {
            PaymentContext memory ctx = _payCtx(customerA, shopA);
            ctx.gasLimit = uint64(bound(gasLimits[i], 21_000, GAS_CAP));
            uint256 cost = uint256(ctx.gasLimit) * FEE_CAP;
            vm.prank(customerA);
            bool ok = sponsor.willPay(ctx);
            assertEq(ok, spent + cost <= budget, "approved iff it fits");
            if (ok) spent += cost;
            (, uint256 onChain,) = sponsor.shopBudget(shopA);
            assertEq(onChain, spent);
        }
    }

    /// Rule 8: a pass signed by any key other than the shop's signer is refused.
    function testFuzz_passFromWrongSignerRefused(uint256 key) public {
        key = bound(key, 1, SECP256K1_ORDER - 1);
        vm.assume(key != operatorKey);
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = _pass(shopA, customerA, validUntil, key);
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    /// Rule 8: random payerData is refused cleanly (no revert, nothing written).
    function testFuzz_randomPayerDataRefused(bytes calldata junk) public {
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.payerData = junk;
        vm.prank(customerA);
        (bool ok, bytes4 reason,,) = sponsor.checkPayment(ctx);
        assertFalse(ok);
        assertTrue(
            reason == PharoShopSponsor.BadVoucher.selector
                || reason == PharoShopSponsor.VoucherExpired.selector
        );
        _expectRefused(ctx, reason);
    }

    /// Rule 8 (identity): any address presenting A's pass is refused, whoever it is.
    function testFuzz_someoneElseWithAsPassRefused(address sender) public {
        vm.assume(sender != customerA && sender != address(0));
        PaymentContext memory ctx = _activateCtx(sender, shopA);
        ctx.payerData = _pass(shopA, customerA);
        _expectRefused(ctx, PharoShopSponsor.BadVoucher.selector);
    }

    /// Rule 1: nobody but the sender can trigger willPay for the sender.
    function testFuzz_onlySenderCanAsk(address caller) public {
        vm.assume(caller != customerA);
        _expectRefused(caller, _payCtx(customerA, shopA), PharoShopSponsor.NotSender.selector);
    }

    /// Rule 2: any other chain id is refused.
    function testFuzz_otherChainRefused(uint256 chainId) public {
        vm.assume(chainId != block.chainid);
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.chainId = chainId;
        _expectRefused(ctx, PharoShopSponsor.WrongChain.selector);
    }

    /// Rule 4: any other target is refused.
    function testFuzz_otherTargetRefused(address target) public {
        vm.assume(target != address(sponsor));
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls[0].to = target;
        _expectRefused(ctx, PharoShopSponsor.TargetNotAllowed.selector);
    }

    /// Rule 5: any nonzero value is refused.
    function testFuzz_valueRefused(uint256 value) public {
        vm.assume(value != 0);
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls[0].value = value;
        _expectRefused(ctx, PharoShopSponsor.ValueNotAllowed.selector);
    }

    /// Rule 6: any other function selector is refused.
    function testFuzz_otherSelectorRefused(bytes4 selector, bytes calldata rest) public {
        vm.assume(selector != PharoShopSponsor.pay.selector && selector != PharoShopSponsor.activate.selector);
        PaymentContext memory ctx = _payCtx(customerA, shopA);
        ctx.calls[0].data = abi.encodePacked(selector, rest);
        _expectRefused(ctx, PharoShopSponsor.SelectorNotAllowed.selector);
    }

    /// Rules 8 and 11: passes expire on time, and the daily count resets at midnight UTC.
    function testFuzz_timeWindows(uint256 later) public {
        later = bound(later, 0, 60 days);
        vm.prank(operator);
        sponsor.setLimits(shopA, type(uint128).max, 1); // activation already used today's 1
        vm.warp(START + later);

        PaymentContext memory ctx = _payCtx(customerA, shopA);
        bool sameDay = (START + later) / 1 days == START / 1 days;
        if (START + later > validUntil) _expectRefused(ctx, PharoShopSponsor.VoucherExpired.selector);
        else if (sameDay) _expectRefused(ctx, PharoShopSponsor.DailyLimitReached.selector);
        else _expectApproved(ctx);
    }
}
