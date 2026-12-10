// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {Call, IPharosPayer, ISponsorRegistry, PaymentContext} from "./interfaces/IPharosPayer.sol";

/// @title PharoShopSponsor
/// @notice A "shop pays the gas" checkout for Pharos sponsored transactions (type 0x53).
///
/// How it works, in plain words:
/// 1. The operator (this contract's owner) locks native coin in the Pharos SponsorRegistry as this
///    contract's gas vault, and registers shops, each with its own daily gas budget.
/// 2. A shop gives each customer a signed "pass" (an EIP-712 voucher). The customer puts it in the
///    sponsored transaction's `payerData`.
/// 3. The customer activates once at that shop (`activate`, which also sets a USDC allowance with
///    `permit`), then pays in USDC (`pay`). This contract pays the gas for both, if `willPay` agrees.
///
/// `willPay` runs 12 checks in a fixed order and, if they all pass, reserves the worst-case gas cost
/// (`gasLimit × maxFeePerGas`) against the shop's daily budget and counts one action against the
/// customer's daily limit. `checkPayment` runs the same checks without writing anything and returns
/// the reason (a custom error selector) for any refusal, for previews.
///
/// Fair accounting is not implemented: the shop budget is charged the worst case, not the gas actually
/// used. Keep `gasLimitCap` tight (estimate × 1.2) so the difference stays small.
contract PharoShopSponsor is IPharosPayer, EIP712, Ownable2Step {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------------------------------------

    /// @notice A shop's settings.
    /// @param owner Can pause the shop, change its payout and signer, and revoke customers.
    /// @param perCustomerDailyLimit Most sponsored actions one customer may take at this shop per day.
    /// @param paused While paused, nothing at this shop is sponsored and `activate`/`pay` revert.
    /// @param payout Where customers' USDC payments go.
    /// @param signer Signs this shop's customer passes. Changing it cancels every pass already issued.
    /// @param dailyGasBudget Most native coin (wei) this contract will reserve for this shop per day.
    /// @param name Display name.
    struct Shop {
        address owner;
        uint32 perCustomerDailyLimit;
        bool paused;
        address payout;
        address signer;
        uint128 dailyGasBudget;
        string name;
    }

    /// @dev One storage slot per customer per shop. `used` counts sponsored actions on day `day`.
    struct Customer {
        bool activated;
        bool revoked;
        uint32 day;
        uint32 used;
    }

    /// @dev One storage slot per shop. `spentWei` is the gas reserved on day `day`.
    struct ShopDay {
        uint32 day;
        uint224 spentWei;
    }

    // ------------------------------------------------------------------------------------------------
    // Errors. Each `willPay` refusal reason is one of these; the body functions revert with them too.
    // ------------------------------------------------------------------------------------------------

    /// @notice Rule 1: `willPay` was called by someone other than the transaction's sender.
    error NotSender();
    /// @notice Rule 2: the transaction is for another chain.
    error WrongChain();
    /// @notice Rule 3: the transaction does not contain exactly one call.
    error NotSingleCall();
    /// @notice Rule 4: the call goes to a contract other than this one.
    error TargetNotAllowed();
    /// @notice Rule 5: the call sends native coin.
    error ValueNotAllowed();
    /// @notice Rule 6: the call is not `activate` or `pay`.
    error SelectorNotAllowed();
    /// @notice Rule 6: the call data has the wrong length for its function.
    error MalformedCall();
    /// @notice Rule 6: `activate` from a customer already activated at this shop.
    error AlreadyActivated();
    /// @notice Rule 6: `pay` from a customer not yet activated at this shop.
    error NotActivated();
    /// @notice Rule 7: no shop has this id.
    error UnknownShop();
    /// @notice Rule 7: the shop is paused.
    error ShopPaused();
    /// @notice Rule 8: the pass is missing, malformed, for another shop or customer, or not signed by the shop.
    error BadVoucher();
    /// @notice Rule 8: the pass's `validUntil` time has passed.
    error VoucherExpired();
    /// @notice Rule 8: the shop revoked this customer.
    error CustomerRevoked();
    /// @notice Rule 9: `gasLimit` is above `gasLimitCap`.
    error GasLimitTooHigh();
    /// @notice Rule 10: `maxFeePerGas` is above `maxFeeCap`.
    error FeeTooHigh();
    /// @notice Rule 11: the customer has used all of today's sponsored actions at this shop.
    error DailyLimitReached();
    /// @notice Rule 12: the shop's daily gas budget cannot cover this transaction's worst-case cost.
    error ShopBudgetExhausted();

    /// @notice Caller is not this shop's owner.
    error NotShopOwner();
    /// @notice Caller is neither this shop's owner nor the operator.
    error NotShopOwnerOrOperator();
    /// @notice An address argument was zero.
    error ZeroAddress();
    /// @notice A limit argument was zero or too large.
    error InvalidLimit();
    /// @notice `pay` with amount 0.
    error ZeroAmount();
    /// @notice This order id was already paid at this shop.
    error DuplicateOrder();
    /// @notice `permit` failed and the existing USDC allowance is below the requested one.
    error PermitFailed();
    /// @notice Sending native coin out of this contract failed.
    error NativeTransferFailed();

    // ------------------------------------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------------------------------------

    /// @notice `willPay` approved a transaction and reserved `reservedWei` of the shop's budget for it.
    event Sponsored(uint256 indexed shopId, address indexed customer, uint64 nonce, uint256 reservedWei);
    event Activated(uint256 indexed shopId, address indexed customer);
    event Paid(uint256 indexed shopId, address indexed customer, uint256 amount, bytes32 indexed orderId);

    event ShopRegistered(
        uint256 indexed shopId,
        address indexed owner,
        string name,
        address payout,
        address signer,
        uint128 dailyGasBudget,
        uint32 perCustomerDailyLimit
    );
    event ShopOwnerChanged(uint256 indexed shopId, address indexed newOwner);
    event ShopPausedSet(uint256 indexed shopId, bool paused);
    event ShopLimitsSet(uint256 indexed shopId, uint128 dailyGasBudget, uint32 perCustomerDailyLimit);
    event PayoutSet(uint256 indexed shopId, address payout);
    event SignerRotated(uint256 indexed shopId, address signer);
    event CustomerRevocationSet(uint256 indexed shopId, address indexed customer, bool revoked);
    event CapsSet(uint64 gasLimitCap, uint256 maxFeeCap);
    event VaultFunded(uint256 amount);
    event NativeWithdrawn(address indexed to, uint256 amount);

    // ------------------------------------------------------------------------------------------------
    // Constants and storage
    // ------------------------------------------------------------------------------------------------

    /// @notice EIP-712 type of a customer pass.
    bytes32 public constant PASS_TYPEHASH =
        keccak256("Pass(uint256 shopId,address customer,uint64 validUntil)");

    /// @dev Exact call-data lengths: selector + 6 words for `activate`, selector + 3 words for `pay`.
    uint256 private constant ACTIVATE_CALLDATA_LENGTH = 4 + 6 * 32;
    uint256 private constant PAY_CALLDATA_LENGTH = 4 + 3 * 32;
    /// @dev `abi.encode(uint256 shopId, uint64 validUntil, bytes signature)` with a 65-byte signature.
    uint256 private constant PAYER_DATA_LENGTH = 7 * 32;

    /// @notice The payment token (Circle test USDC on Atlantic). Must support EIP-2612 `permit`.
    IERC20 public immutable token;
    /// @notice The Pharos SponsorRegistry that holds this contract's gas vault.
    ISponsorRegistry public immutable registry;

    /// @notice Highest `gasLimit` this contract will sponsor.
    uint64 public gasLimitCap;
    /// @notice Highest `maxFeePerGas` this contract will sponsor. Keep it equal to the vault's max gas price.
    uint256 public maxFeeCap;
    /// @notice Number of shops registered. Shop ids run from 1 to `shopCount`.
    uint256 public shopCount;

    mapping(uint256 shopId => Shop) private _shops;
    mapping(uint256 shopId => ShopDay) private _shopDays;
    mapping(uint256 shopId => mapping(address customer => Customer)) private _customers;
    /// @notice Whether an order id has been paid at a shop. Stops a retried payment from charging twice.
    mapping(uint256 shopId => mapping(bytes32 orderId => bool)) public orderPaid;

    // ------------------------------------------------------------------------------------------------
    // Setup
    // ------------------------------------------------------------------------------------------------

    /// @param token_ Payment token with EIP-2612 `permit`.
    /// @param registry_ Pharos SponsorRegistry.
    /// @param gasLimitCap_ Highest gas limit to sponsor.
    /// @param maxFeeCap_ Highest max fee per gas to sponsor (1 gwei on Atlantic).
    /// @param operator The owner of this contract: registers shops, sets budgets, manages the vault.
    constructor(
        IERC20 token_,
        ISponsorRegistry registry_,
        uint64 gasLimitCap_,
        uint256 maxFeeCap_,
        address operator
    ) EIP712("PharoShop", "1") Ownable(operator) {
        if (address(token_) == address(0) || address(registry_) == address(0)) {
            revert ZeroAddress();
        }
        token = token_;
        registry = registry_;
        _setCaps(gasLimitCap_, maxFeeCap_);
    }

    /// @notice Accepts native coin, for example the vault balance returned by `claimVaultWithdrawal`.
    receive() external payable {}

    // ------------------------------------------------------------------------------------------------
    // ERC-165: the registry checks these three answers before it accepts a vault deposit.
    // ------------------------------------------------------------------------------------------------

    /// @notice Says which interfaces this contract supports: ERC-165 itself and `willPay` (0x1e0cf379).
    /// @dev Returns false for 0xffffffff, as ERC-165 requires.
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == type(IPharosPayer).interfaceId;
    }

    // ------------------------------------------------------------------------------------------------
    // Sponsorship policy
    // ------------------------------------------------------------------------------------------------

    /// @notice Called by the Pharos node before a sponsored transaction runs. Returns true to pay its gas.
    /// @dev On approval this reserves `gasLimit × maxFeePerGas` from the shop's daily budget, counts one
    /// action against the customer's daily limit and emits `Sponsored`. These writes are kept even if the
    /// transaction body later reverts, so a failed payment still uses quota (the vault really paid for it).
    /// On refusal nothing is written. Use `checkPayment` to learn why.
    function willPay(PaymentContext calldata ctx) external returns (bool) {
        (bytes4 reason, uint256 shopId, uint256 reservedWei) = _check(ctx, msg.sender);
        if (reason != bytes4(0)) return false;

        uint32 today = _today();
        Customer storage c = _customers[shopId][ctx.sender];
        if (c.day != today) {
            c.day = today;
            c.used = 0;
        }
        c.used += 1;

        ShopDay storage s = _shopDays[shopId];
        if (s.day != today) {
            s.day = today;
            s.spentWei = 0;
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        s.spentWei += uint224(reservedWei); // safe: reservedWei <= dailyGasBudget (uint128), checked in _check

        emit Sponsored(shopId, ctx.sender, ctx.nonce, reservedWei);
        return true;
    }

    /// @notice Runs every `willPay` check without writing anything. For previews and the SDK's preflight.
    /// @dev Call it (with `eth_call`) from the transaction's real sender, or rule 1 fails.
    /// @return ok True if `willPay` would approve right now.
    /// @return reason Zero if ok, otherwise the selector of the custom error that names the failed rule.
    /// @return shopId The shop named in the call (0 if the call could not be read).
    /// @return reservedWei What approval would reserve from the shop's budget.
    function checkPayment(PaymentContext calldata ctx)
        external
        view
        returns (bool ok, bytes4 reason, uint256 shopId, uint256 reservedWei)
    {
        (reason, shopId, reservedWei) = _check(ctx, msg.sender);
        ok = reason == bytes4(0);
    }

    /// @dev The 12 rules, in order. Returns the first failed rule's error selector, or zero.
    function _check(PaymentContext calldata ctx, address caller)
        internal
        view
        returns (bytes4 reason, uint256 shopId, uint256 reservedWei)
    {
        // 1. Only the transaction's own sender may ask (the node calls with msg.sender = sender).
        if (ctx.sender != caller) return (NotSender.selector, 0, 0);
        // 2. Same chain.
        if (ctx.chainId != block.chainid) return (WrongChain.selector, 0, 0);
        // 3. Exactly one call.
        if (ctx.calls.length != 1) return (NotSingleCall.selector, 0, 0);
        Call calldata call = ctx.calls[0];
        // 4. The call goes to this contract.
        if (call.to != address(this)) return (TargetNotAllowed.selector, 0, 0);
        // 5. No native coin moves.
        if (call.value != 0) return (ValueNotAllowed.selector, 0, 0);

        // 6. The call is `activate` (only before activation) or `pay` (only after).
        bytes calldata data = call.data;
        if (data.length < 4) return (SelectorNotAllowed.selector, 0, 0);
        bytes4 selector = bytes4(data[:4]);
        bool isActivate = selector == this.activate.selector;
        if (!isActivate && selector != this.pay.selector) return (SelectorNotAllowed.selector, 0, 0);
        if (data.length != (isActivate ? ACTIVATE_CALLDATA_LENGTH : PAY_CALLDATA_LENGTH)) {
            return (MalformedCall.selector, 0, 0);
        }
        shopId = uint256(bytes32(data[4:36]));
        Customer memory c = _customers[shopId][caller];
        if (isActivate && c.activated) return (AlreadyActivated.selector, shopId, 0);
        if (!isActivate && !c.activated) return (NotActivated.selector, shopId, 0);

        // 7. The shop exists and is open.
        Shop storage shop = _shops[shopId];
        if (shop.owner == address(0)) return (UnknownShop.selector, shopId, 0);
        if (shop.paused) return (ShopPaused.selector, shopId, 0);

        // 8. A valid pass from this shop, for this sender, not revoked.
        reason = _checkVoucher(ctx.payerData, shopId, caller, shop.signer);
        if (reason != bytes4(0)) return (reason, shopId, 0);
        if (c.revoked) return (CustomerRevoked.selector, shopId, 0);

        // 9. Gas limit within the cap.
        if (ctx.gasLimit > gasLimitCap) return (GasLimitTooHigh.selector, shopId, 0);
        // 10. Fee within the cap.
        if (ctx.maxFeePerGas > maxFeeCap) return (FeeTooHigh.selector, shopId, 0);

        uint32 today = _today();
        // 11. Customer still has actions left today at this shop.
        uint256 usedToday = c.day == today ? c.used : 0;
        if (usedToday >= shop.perCustomerDailyLimit) return (DailyLimitReached.selector, shopId, 0);

        // 12. The shop's daily budget covers the worst case.
        reservedWei = uint256(ctx.gasLimit) * ctx.maxFeePerGas;
        ShopDay memory s = _shopDays[shopId];
        uint256 spentToday = s.day == today ? s.spentWei : 0;
        if (spentToday + reservedWei > shop.dailyGasBudget) return (ShopBudgetExhausted.selector, shopId, 0);

        return (bytes4(0), shopId, reservedWei);
    }

    /// @dev Reads `payerData` = abi.encode(uint256 shopId, uint64 validUntil, bytes signature) by hand,
    /// so malformed data is refused with `BadVoucher` instead of reverting.
    function _checkVoucher(bytes calldata payerData, uint256 shopId, address customer, address signer)
        internal
        view
        returns (bytes4)
    {
        if (payerData.length != PAYER_DATA_LENGTH) return BadVoucher.selector;
        uint256 voucherShopId = uint256(bytes32(payerData[0:32]));
        uint256 validUntil = uint256(bytes32(payerData[32:64]));
        uint256 sigOffset = uint256(bytes32(payerData[64:96]));
        uint256 sigLength = uint256(bytes32(payerData[96:128]));
        if (voucherShopId != shopId || validUntil > type(uint64).max || sigOffset != 0x60 || sigLength != 65)
        {
            return BadVoucher.selector;
        }
        if (block.timestamp > validUntil) return VoucherExpired.selector;

        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(PASS_TYPEHASH, shopId, customer, validUntil)));
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, payerData[128:193]);
        if (err != ECDSA.RecoverError.NoError || recovered != signer) return BadVoucher.selector;
        return bytes4(0);
    }

    // ------------------------------------------------------------------------------------------------
    // Customer actions (sponsored by `willPay`, or sent normally with the customer's own gas)
    // ------------------------------------------------------------------------------------------------

    /// @notice Activate once at a shop: records the customer and sets this contract's USDC allowance.
    /// @dev Uses EIP-2612 `permit` signed by the customer. If the permit fails (for example someone already
    /// submitted it), activation still succeeds when the existing allowance is at least `allowance`, so a
    /// customer who approved earlier can pass `allowance = 0` and any signature.
    /// @param shopId The shop.
    /// @param allowance USDC (6 decimals) this contract may move, only ever through the customer's own `pay`.
    /// @param permitDeadline Permit expiry time.
    function activate(
        uint256 shopId,
        uint256 allowance,
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        _requireOpenShop(shopId);
        Customer storage c = _customers[shopId][msg.sender];
        if (c.activated) revert AlreadyActivated();
        if (c.revoked) revert CustomerRevoked();

        c.activated = true;
        emit Activated(shopId, msg.sender);

        try IERC20Permit(address(token))
            .permit(msg.sender, address(this), allowance, permitDeadline, v, r, s) {}
        catch {
            if (token.allowance(msg.sender, address(this)) < allowance) revert PermitFailed();
        }
    }

    /// @notice Pay a shop in USDC. Moves `amount` from the caller to the shop's payout address.
    /// @param orderId The shop's order reference. Each id can be paid once per shop.
    function pay(uint256 shopId, uint256 amount, bytes32 orderId) external {
        Shop storage shop = _requireOpenShop(shopId);
        Customer storage c = _customers[shopId][msg.sender];
        if (!c.activated) revert NotActivated();
        if (c.revoked) revert CustomerRevoked();
        if (amount == 0) revert ZeroAmount();
        if (orderPaid[shopId][orderId]) revert DuplicateOrder();
        orderPaid[shopId][orderId] = true;
        emit Paid(shopId, msg.sender, amount, orderId);

        token.safeTransferFrom(msg.sender, shop.payout, amount);
    }

    // ------------------------------------------------------------------------------------------------
    // Shop management
    // ------------------------------------------------------------------------------------------------

    /// @notice Operator registers a shop and becomes its owner (hand it over with `setShopOwner`).
    /// @param signer Signs customer passes. Zero means the caller.
    /// @param dailyGasBudget Most native coin (wei) reserved for this shop per day.
    /// @param perCustomerDailyLimit Most sponsored actions per customer per day at this shop (we use 5).
    /// @return shopId The new shop's id.
    function registerShop(
        string calldata name,
        address payout,
        address signer,
        uint128 dailyGasBudget,
        uint32 perCustomerDailyLimit
    ) external onlyOwner returns (uint256 shopId) {
        if (payout == address(0)) revert ZeroAddress();
        if (perCustomerDailyLimit == 0) revert InvalidLimit();
        if (signer == address(0)) signer = msg.sender;

        shopId = ++shopCount;
        _shops[shopId] = Shop({
            owner: msg.sender,
            perCustomerDailyLimit: perCustomerDailyLimit,
            paused: false,
            payout: payout,
            signer: signer,
            dailyGasBudget: dailyGasBudget,
            name: name
        });
        emit ShopRegistered(shopId, msg.sender, name, payout, signer, dailyGasBudget, perCustomerDailyLimit);
    }

    /// @notice Operator changes a shop's daily gas budget and per-customer daily limit.
    /// @dev Only the operator, because every shop's budget is paid from the operator's vault.
    function setLimits(uint256 shopId, uint128 dailyGasBudget, uint32 perCustomerDailyLimit)
        external
        onlyOwner
    {
        _requireShop(shopId);
        if (perCustomerDailyLimit == 0) revert InvalidLimit();
        Shop storage shop = _shops[shopId];
        shop.dailyGasBudget = dailyGasBudget;
        shop.perCustomerDailyLimit = perCustomerDailyLimit;
        emit ShopLimitsSet(shopId, dailyGasBudget, perCustomerDailyLimit);
    }

    /// @notice Shop owner or operator pauses or reopens a shop.
    function setShopPaused(uint256 shopId, bool paused) external {
        Shop storage shop = _requireShop(shopId);
        if (msg.sender != shop.owner && msg.sender != owner()) revert NotShopOwnerOrOperator();
        shop.paused = paused;
        emit ShopPausedSet(shopId, paused);
    }

    /// @notice Shop owner hands the shop to a new owner.
    function setShopOwner(uint256 shopId, address newOwner) external {
        Shop storage shop = _requireShopOwner(shopId);
        if (newOwner == address(0)) revert ZeroAddress();
        shop.owner = newOwner;
        emit ShopOwnerChanged(shopId, newOwner);
    }

    /// @notice Shop owner changes where payments go.
    function setPayout(uint256 shopId, address payout) external {
        Shop storage shop = _requireShopOwner(shopId);
        if (payout == address(0)) revert ZeroAddress();
        shop.payout = payout;
        emit PayoutSet(shopId, payout);
    }

    /// @notice Shop owner changes the pass signer. Every pass signed by the old signer stops working.
    function rotateSigner(uint256 shopId, address signer) external {
        Shop storage shop = _requireShopOwner(shopId);
        if (signer == address(0)) revert ZeroAddress();
        shop.signer = signer;
        emit SignerRotated(shopId, signer);
    }

    /// @notice Shop owner stops (or restores) one customer's sponsorship and payments at this shop.
    function setCustomerRevoked(uint256 shopId, address customer, bool revoked) external {
        _requireShopOwner(shopId);
        _customers[shopId][customer].revoked = revoked;
        emit CustomerRevocationSet(shopId, customer, revoked);
    }

    /// @notice Operator sets the highest gas limit and fee this contract will sponsor.
    function setCaps(uint64 gasLimitCap_, uint256 maxFeeCap_) external onlyOwner {
        _setCaps(gasLimitCap_, maxFeeCap_);
    }

    // ------------------------------------------------------------------------------------------------
    // Gas vault (wraps the SponsorRegistry; this contract is the payer, so it must make these calls)
    // ------------------------------------------------------------------------------------------------

    /// @notice Lock the sent native coin in this contract's gas vault. Call `setVaultMaxGasPrice` first.
    /// @dev On Atlantic the vault needs at least 1000 × 20,000,000 × max gas price (20 coins at 1 gwei),
    /// or the node refuses every sponsored transaction naming this contract.
    function fundVault() external payable onlyOwner {
        emit VaultFunded(msg.value);
        registry.lock{value: msg.value}();
    }

    /// @notice Set the highest gas price the vault will pay.
    function setVaultMaxGasPrice(uint256 maxGasPrice) external onlyOwner {
        registry.setMaxGasPrice(maxGasPrice);
    }

    /// @notice Start withdrawing the whole vault. Sponsorship stops while the exit is pending.
    function requestVaultWithdrawal() external onlyOwner {
        registry.withdraw(registry.lockedBalanceOf(address(this)));
    }

    /// @notice Finish the vault withdrawal after the delay. The coin arrives in this contract.
    function claimVaultWithdrawal() external onlyOwner {
        registry.claim();
    }

    /// @notice Send native coin held by this contract (for example after a vault claim).
    function withdrawNative(address payable to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        emit NativeWithdrawn(to, amount);
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert NativeTransferFailed();
    }

    // ------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------

    /// @notice A shop's settings.
    function getShop(uint256 shopId) external view returns (Shop memory) {
        return _shops[shopId];
    }

    /// @notice A shop's gas budget today: the limit, what has been reserved, and what is left.
    function shopBudget(uint256 shopId)
        external
        view
        returns (uint256 daily, uint256 spentToday, uint256 remaining)
    {
        daily = _shops[shopId].dailyGasBudget;
        ShopDay memory s = _shopDays[shopId];
        spentToday = s.day == _today() ? s.spentWei : 0;
        remaining = spentToday >= daily ? 0 : daily - spentToday;
    }

    /// @notice A customer's standing at a shop, and sponsored actions used and left today.
    function customerStatus(uint256 shopId, address customer)
        external
        view
        returns (bool activated, bool revoked, uint256 usedToday, uint256 remainingToday)
    {
        Customer memory c = _customers[shopId][customer];
        activated = c.activated;
        revoked = c.revoked;
        usedToday = c.day == _today() ? c.used : 0;
        uint256 limit = _shops[shopId].perCustomerDailyLimit;
        remainingToday = usedToday >= limit ? 0 : limit - usedToday;
    }

    /// @notice The EIP-712 digest a shop signer signs for a customer pass.
    function passDigest(uint256 shopId, address customer, uint64 validUntil) external view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(PASS_TYPEHASH, shopId, customer, validUntil)));
    }

    /// @notice The EIP-712 domain separator for passes.
    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ------------------------------------------------------------------------------------------------
    // Internal helpers
    // ------------------------------------------------------------------------------------------------

    function _today() internal view returns (uint32) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(block.timestamp / 1 days); // safe: uint32 days lasts until the year 11 million
    }

    function _setCaps(uint64 gasLimitCap_, uint256 maxFeeCap_) internal {
        // A fee cap above 2^128 could overflow the budget arithmetic; no real chain needs one.
        if (gasLimitCap_ == 0 || maxFeeCap_ == 0 || maxFeeCap_ > type(uint128).max) revert InvalidLimit();
        gasLimitCap = gasLimitCap_;
        maxFeeCap = maxFeeCap_;
        emit CapsSet(gasLimitCap_, maxFeeCap_);
    }

    function _requireShop(uint256 shopId) internal view returns (Shop storage shop) {
        shop = _shops[shopId];
        if (shop.owner == address(0)) revert UnknownShop();
    }

    function _requireOpenShop(uint256 shopId) internal view returns (Shop storage shop) {
        shop = _requireShop(shopId);
        if (shop.paused) revert ShopPaused();
    }

    function _requireShopOwner(uint256 shopId) internal view returns (Shop storage shop) {
        shop = _requireShop(shopId);
        if (msg.sender != shop.owner) revert NotShopOwner();
    }
}
