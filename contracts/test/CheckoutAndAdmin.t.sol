// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {BaseTest} from "./Base.t.sol";
import {PharoShopSponsor} from "../src/PharoShopSponsor.sol";
import {MockSponsorRegistry} from "./mocks/MockSponsorRegistry.sol";
import {PaymentContext} from "../src/interfaces/IPharosPayer.sol";

/// @notice The transaction bodies (activate, pay) and every owner/shop control.
contract CheckoutTest is BaseTest {
    function test_activate_setsAllowanceWithPermit() public {
        _activate(customerA, customerAKey, shopA);
        (bool activated,,,) = sponsor.customerStatus(shopA, customerA);
        assertTrue(activated);
        assertEq(usdc.allowance(customerA, address(sponsor)), 500e6);
    }

    function test_activate_stillWorksIfSomeoneUsedThePermitFirst() public {
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(customerAKey, customerA, 500e6, START + 1 days);
        usdc.permit(customerA, address(sponsor), 500e6, START + 1 days, v, r, s); // front-run
        vm.prank(customerA);
        sponsor.activate(shopA, 500e6, START + 1 days, v, r, s);
        (bool activated,,,) = sponsor.customerStatus(shopA, customerA);
        assertTrue(activated);
    }

    function test_activate_withExistingApprovalAndNoPermit() public {
        vm.prank(customerA);
        usdc.approve(address(sponsor), 100e6);
        vm.prank(customerA);
        sponsor.activate(shopA, 0, 0, 0, bytes32(0), bytes32(0));
        (bool activated,,,) = sponsor.customerStatus(shopA, customerA);
        assertTrue(activated);
    }

    function test_activate_revertsWhenPermitFailsAndNoAllowance() public {
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.PermitFailed.selector);
        sponsor.activate(shopA, 500e6, START + 1 days, 27, bytes32(uint256(1)), bytes32(uint256(2)));
    }

    function test_activate_revertsTwice() public {
        _activate(customerA, customerAKey, shopA);
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.AlreadyActivated.selector);
        sponsor.activate(shopA, 0, 0, 0, bytes32(0), bytes32(0));
    }

    function test_activate_revertsForRevokedCustomer() public {
        vm.prank(operator);
        sponsor.setCustomerRevoked(shopA, customerA, true);
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.CustomerRevoked.selector);
        sponsor.activate(shopA, 0, 0, 0, bytes32(0), bytes32(0));
    }

    function test_activate_revertsAtUnknownOrPausedShop() public {
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.UnknownShop.selector);
        sponsor.activate(99, 0, 0, 0, bytes32(0), bytes32(0));

        vm.prank(operator);
        sponsor.setShopPaused(shopA, true);
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.ShopPaused.selector);
        sponsor.activate(shopA, 0, 0, 0, bytes32(0), bytes32(0));
    }

    function test_pay_movesUsdcToShopPayoutAndEmitsPaid() public {
        _activate(customerA, customerAKey, shopA);
        _sponsorPay(customerA, shopA);

        vm.expectEmit(address(sponsor));
        emit PharoShopSponsor.Paid(shopA, customerA, 12.5e6, "order-1");
        vm.prank(customerA);
        sponsor.pay(shopA, 12.5e6, "order-1");

        assertEq(usdc.balanceOf(payoutA), 12.5e6);
        assertEq(usdc.balanceOf(customerA), 1_000e6 - 12.5e6);
        assertTrue(sponsor.orderPaid(shopA, "order-1"));
    }

    function test_pay_revertsForDuplicateOrder() public {
        _activate(customerA, customerAKey, shopA);
        vm.startPrank(customerA);
        sponsor.pay(shopA, 1e6, "order-1");
        vm.expectRevert(PharoShopSponsor.DuplicateOrder.selector);
        sponsor.pay(shopA, 1e6, "order-1");
        vm.stopPrank();
    }

    function test_pay_sameOrderIdAtAnotherShopIsFine() public {
        _activate(customerA, customerAKey, shopA);
        _activate(customerA, customerAKey, shopB);
        vm.startPrank(customerA);
        sponsor.pay(shopA, 1e6, "order-1");
        sponsor.pay(shopB, 1e6, "order-1");
        vm.stopPrank();
        assertEq(usdc.balanceOf(payoutB), 1e6);
    }

    function test_pay_revertsWhenNotActivatedRevokedPausedOrZero() public {
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.NotActivated.selector);
        sponsor.pay(shopA, 1e6, "x");

        _activate(customerA, customerAKey, shopA);
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.ZeroAmount.selector);
        sponsor.pay(shopA, 0, "x");

        vm.prank(operator);
        sponsor.setCustomerRevoked(shopA, customerA, true);
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.CustomerRevoked.selector);
        sponsor.pay(shopA, 1e6, "x");

        vm.startPrank(operator);
        sponsor.setCustomerRevoked(shopA, customerA, false);
        sponsor.setShopPaused(shopA, true);
        vm.stopPrank();
        vm.prank(customerA);
        vm.expectRevert(PharoShopSponsor.ShopPaused.selector);
        sponsor.pay(shopA, 1e6, "x");
    }

    function test_pay_cannotSpendBeyondThePermittedAllowance() public {
        _activate(customerA, customerAKey, shopA); // 500 USDC allowance
        vm.prank(customerA);
        vm.expectRevert();
        sponsor.pay(shopA, 501e6, "too-much");
    }

    /// Runs willPay for a pay at `shopId` as `customer` (what the node does before the body).
    function _sponsorPay(address customer, uint256 shopId) internal {
        PaymentContext memory ctx = _payCtx(customer, shopId); // build first: it makes calls of its own
        vm.prank(customer);
        assertTrue(sponsor.willPay(ctx));
    }
}

contract AdminTest is BaseTest {
    // ---------------------------------------------------------------------------------------------
    // Shops
    // ---------------------------------------------------------------------------------------------

    function test_registerShop_storesSettingsAndDefaultsSignerToCaller() public view {
        PharoShopSponsor.Shop memory s = sponsor.getShop(shopA);
        assertEq(s.owner, operator);
        assertEq(s.signer, operator);
        assertEq(s.payout, payoutA);
        assertEq(s.dailyGasBudget, SHOP_A_BUDGET);
        assertEq(s.perCustomerDailyLimit, DAILY_LIMIT);
        assertEq(s.name, "Mama Tunde Provisions");
        assertEq(sponsor.shopCount(), 2);
    }

    function test_registerShop_onlyOperator() public {
        vm.prank(strangerC);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, strangerC));
        sponsor.registerShop("Fake", strangerC, strangerC, 1 ether, 100);
    }

    function test_registerShop_rejectsBadArguments() public {
        vm.startPrank(operator);
        vm.expectRevert(PharoShopSponsor.ZeroAddress.selector);
        sponsor.registerShop("x", address(0), address(0), 1, 1);
        vm.expectRevert(PharoShopSponsor.InvalidLimit.selector);
        sponsor.registerShop("x", payoutA, address(0), 1, 0);
        vm.stopPrank();
    }

    function test_setLimits_onlyOperator_andApplies() public {
        vm.prank(strangerC);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, strangerC));
        sponsor.setLimits(shopA, 1 ether, 100);

        vm.prank(operator);
        sponsor.setLimits(shopA, 1 ether, 7);
        PharoShopSponsor.Shop memory s = sponsor.getShop(shopA);
        assertEq(s.dailyGasBudget, 1 ether);
        assertEq(s.perCustomerDailyLimit, 7);
    }

    function test_setLimits_rejectsZeroLimitAndUnknownShop() public {
        vm.startPrank(operator);
        vm.expectRevert(PharoShopSponsor.InvalidLimit.selector);
        sponsor.setLimits(shopA, 1, 0);
        vm.expectRevert(PharoShopSponsor.UnknownShop.selector);
        sponsor.setLimits(99, 1, 1);
        vm.stopPrank();
    }

    function test_shopOwnerControls_onlyShopOwner() public {
        vm.startPrank(strangerC);
        vm.expectRevert(PharoShopSponsor.NotShopOwner.selector);
        sponsor.setPayout(shopA, strangerC);
        vm.expectRevert(PharoShopSponsor.NotShopOwner.selector);
        sponsor.rotateSigner(shopA, strangerC);
        vm.expectRevert(PharoShopSponsor.NotShopOwner.selector);
        sponsor.setCustomerRevoked(shopA, customerA, true);
        vm.expectRevert(PharoShopSponsor.NotShopOwner.selector);
        sponsor.setShopOwner(shopA, strangerC);
        vm.expectRevert(PharoShopSponsor.NotShopOwnerOrOperator.selector);
        sponsor.setShopPaused(shopA, true);
        vm.stopPrank();
    }

    function test_setShopOwner_handsOverControl() public {
        address newOwner = makeAddr("shopkeeper");
        vm.prank(operator);
        sponsor.setShopOwner(shopA, newOwner);

        vm.prank(newOwner);
        sponsor.setPayout(shopA, newOwner);
        assertEq(sponsor.getShop(shopA).payout, newOwner);

        vm.prank(operator); // the old owner can no longer manage it...
        vm.expectRevert(PharoShopSponsor.NotShopOwner.selector);
        sponsor.setPayout(shopA, operator);

        vm.prank(operator); // ...but the operator can still pause it
        sponsor.setShopPaused(shopA, true);
        assertTrue(sponsor.getShop(shopA).paused);
    }

    function test_shopOwnerControls_rejectZeroAddresses() public {
        vm.startPrank(operator);
        vm.expectRevert(PharoShopSponsor.ZeroAddress.selector);
        sponsor.setPayout(shopA, address(0));
        vm.expectRevert(PharoShopSponsor.ZeroAddress.selector);
        sponsor.rotateSigner(shopA, address(0));
        vm.expectRevert(PharoShopSponsor.ZeroAddress.selector);
        sponsor.setShopOwner(shopA, address(0));
        vm.stopPrank();
    }

    function test_setCaps_onlyOperator_andRejectsZeroOrHuge() public {
        vm.prank(strangerC);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, strangerC));
        sponsor.setCaps(1, 1);

        vm.startPrank(operator);
        vm.expectRevert(PharoShopSponsor.InvalidLimit.selector);
        sponsor.setCaps(0, 1 gwei);
        vm.expectRevert(PharoShopSponsor.InvalidLimit.selector);
        sponsor.setCaps(100_000, 0);
        vm.expectRevert(PharoShopSponsor.InvalidLimit.selector);
        sponsor.setCaps(100_000, uint256(type(uint128).max) + 1);
        sponsor.setCaps(250_000, 2 gwei);
        vm.stopPrank();
        assertEq(sponsor.gasLimitCap(), 250_000);
        assertEq(sponsor.maxFeeCap(), 2 gwei);
    }

    // ---------------------------------------------------------------------------------------------
    // Vault
    // ---------------------------------------------------------------------------------------------

    function test_vault_lockPassesTheRegistryErc165Probes() public {
        vm.deal(operator, 21 ether);
        vm.startPrank(operator);
        sponsor.setVaultMaxGasPrice(1 gwei);
        sponsor.fundVault{value: 21 ether}();
        vm.stopPrank();
        assertEq(registry.lockedBalanceOf(address(sponsor)), 21 ether);
        assertEq(registry.maxGasPriceOf(address(sponsor)), 1 gwei);
    }

    function test_vault_lockFailsBeforeMaxGasPriceIsSet() public {
        vm.deal(operator, 1 ether);
        vm.prank(operator);
        vm.expectRevert(MockSponsorRegistry.MaxGasPriceNotSet.selector);
        sponsor.fundVault{value: 1 ether}();
    }

    function test_vault_fullExitAndWithdraw() public {
        vm.deal(operator, 21 ether);
        vm.startPrank(operator);
        sponsor.setVaultMaxGasPrice(1 gwei);
        sponsor.fundVault{value: 21 ether}();
        sponsor.requestVaultWithdrawal();
        (uint256 pending, uint256 ready) = registry.withdrawalOf(address(sponsor));
        assertEq(pending, 21 ether);

        vm.expectRevert(MockSponsorRegistry.TooEarly.selector);
        sponsor.claimVaultWithdrawal();

        vm.roll(ready);
        sponsor.claimVaultWithdrawal();
        assertEq(address(sponsor).balance, 21 ether);

        address payable treasury = payable(makeAddr("treasury"));
        sponsor.withdrawNative(treasury, 21 ether);
        vm.stopPrank();
        assertEq(treasury.balance, 21 ether);
    }

    function test_vault_functionsAreOperatorOnly() public {
        vm.deal(strangerC, 1 ether);
        vm.startPrank(strangerC);
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, strangerC);
        vm.expectRevert(err);
        sponsor.fundVault{value: 1 ether}();
        vm.expectRevert(err);
        sponsor.setVaultMaxGasPrice(1);
        vm.expectRevert(err);
        sponsor.requestVaultWithdrawal();
        vm.expectRevert(err);
        sponsor.claimVaultWithdrawal();
        vm.expectRevert(err);
        sponsor.withdrawNative(payable(strangerC), 0);
        vm.stopPrank();
    }

    function test_ownership_isTwoStep() public {
        address next = makeAddr("nextOperator");
        vm.prank(operator);
        sponsor.transferOwnership(next);
        assertEq(sponsor.owner(), operator, "not moved until accepted");
        vm.prank(next);
        sponsor.acceptOwnership();
        assertEq(sponsor.owner(), next);
    }
}
