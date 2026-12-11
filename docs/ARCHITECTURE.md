# PharoShop architecture

## Parts

| Part | Where | Role |
|---|---|---|
| `PharoShopSponsor` | `contracts/src/PharoShopSponsor.sol` | The sponsor **policy** (`willPay`) and the **checkout** (`activate`, `pay`) in one contract. Also wraps the SponsorRegistry vault calls. |
| `IPharosPayer` | `contracts/src/interfaces/IPharosPayer.sol` | The exact `PaymentContext` / `willPay` types from the Pharos spec, plus the registry interface. Reusable by any payer contract. |
| SponsorRegistry (Pharos) | `0x6971…F6C5` | Holds each payer's locked gas vault and settles fees per block. |
| Circle test USDC | `0xcfC8…Fc8B` | Payment token (6 decimals, EIP-2612 `permit`). |
| 0x53 encoder | `scripts/lib/tx53.mjs` | Builds and signs type-0x53 sponsored transactions (viem/ethers can't). |
| Proof scripts | `scripts/verify-boundaries.mjs`, `scripts/verify-proof.mjs`, `scripts/rehearse.mjs` | Staged on-chain proof, re-verification from chain, and a local rehearsal. |

## Roles

| Role | Can do |
|---|---|
| **Operator** (contract owner, two-step transfer) | Register shops, set each shop's daily gas budget and per-customer limit, set the gas/fee caps, pause any shop, manage the vault. Trusted: every shop's gas comes from the operator's vault. |
| **Shop owner** | Pause its shop, change payout address, rotate the pass signer (revokes every pass), revoke or restore one customer, hand the shop to a new owner. |
| **Pass signer** | Signs customer passes off-chain (EIP-712). Never needs gas. |
| **Customer** | Activates once per shop, then pays. Never pays gas when sponsored. |

## A sponsored payment, step by step

```mermaid
sequenceDiagram
    autonumber
    participant Shop as Shop (pass signer)
    participant Cust as Customer wallet
    participant Node as Pharos node
    participant PS as PharoShopSponsor
    participant Reg as SponsorRegistry vault
    participant USDC as Test USDC

    Shop-->>Cust: Pass = EIP-712 sig over (shopId, customer, validUntil), off-chain (QR)
    Cust->>Cust: preflight: checkPayment(ctx) from own address → ok?
    Cust->>Node: 0x53 tx: to=PS, data=pay(shopId, amount, orderId), payer=PS, payerData=pass
    Node->>PS: willPay(ctx) with msg.sender = customer
    PS->>PS: 12 checks, then reserve gasLimit × maxFeePerGas from the shop's day budget, count 1 customer action, emit Sponsored
    PS-->>Node: true
    Node->>PS: run body: pay(shopId, amount, orderId)
    PS->>USDC: transferFrom(customer → shop payout, amount)
    Node->>Reg: settle: vault pays gasUsed × price
    Note over Cust: customer PHRS balance unchanged
```

Activation is the same flow with `activate(shopId, allowance, deadline, v, r, s)`, which records
the customer and sets the USDC allowance with the customer's `permit` signature.

## `willPay` checks, in order

The first failed check decides the refusal reason. `checkPayment(ctx)` runs the same code without
writing and returns that reason as a custom-error selector.

| # | Check | Refusal |
|---|---|---|
| 1 | `ctx.sender == msg.sender` | `NotSender` |
| 2 | `ctx.chainId == block.chainid` | `WrongChain` |
| 3 | exactly one call | `NotSingleCall` |
| 4 | call target is this contract | `TargetNotAllowed` |
| 5 | call value is 0 | `ValueNotAllowed` |
| 6 | selector is `activate` (not yet activated) or `pay` (activated), exact call-data length | `SelectorNotAllowed`, `MalformedCall`, `AlreadyActivated`, `NotActivated` |
| 7 | shop exists and is not paused | `UnknownShop`, `ShopPaused` |
| 8 | pass is well formed, for this shop, unexpired, signed by the shop's signer for this sender; customer not revoked | `BadVoucher`, `VoucherExpired`, `CustomerRevoked` |
| 9 | `gasLimit ≤ gasLimitCap` | `GasLimitTooHigh` |
| 10 | `maxFeePerGas ≤ maxFeeCap` | `FeeTooHigh` |
| 11 | customer's actions today at this shop < limit | `DailyLimitReached` |
| 12 | shop's reserved gas today + `gasLimit × maxFeePerGas` ≤ daily budget | `ShopBudgetExhausted` |

`payerData` is parsed by hand (`abi.encode(uint256 shopId, uint64 validUntil, bytes sig65)`,
exactly 224 bytes), so malformed data is refused with `BadVoucher` instead of reverting.

## Storage written by `willPay`

| Slot | Key | Contents | Effect on parallel execution |
|---|---|---|---|
| Customer | `(shopId, customer)` | `activated, revoked, day, used` (one slot) | Different customers never conflict |
| Shop day | `shopId` | `day, spentWei` (one slot) | One shop's customers run one after another; other shops are independent |

Approval writes are kept even if the body reverts (Pharos rule), so a failed `pay` still uses
quota: the vault really paid for it. A refusal writes nothing.

## Design choices

- **Worst-case reservation, no refund.** `willPay` can't know `gasUsed`, so it reserves
  `gasLimit × maxFeePerGas`. The over-reservation is `gasLimit − gasUsed`; keep `gasLimitCap`
  tight (estimate × 1.2). A refund path needs an on-chain probe of `tx.gasprice` and `gasleft()`
  inside a 0x53 body, which we couldn't fund.
- **Daily windows use `block.timestamp / 1 days`.** A day rollover only loosens limits, so a
  preview "yes" can't turn into "no" because of it.
- **Operator-only registration.** Shops spend the operator's vault, so only the operator creates
  shops and sets budgets.
- **No external calls in `willPay`.** Signature recovery is a precompile; everything else is storage reads.

## Gas (Atlantic, measured)

| Transaction | gasUsed |
|---|---|
| Deploy | 3,447,458 |
| `registerShop` | 146,433–163,569 |
| `willPay` approval, direct call (first write of both slots) | 95,771 |
| `willPay` refusal, direct call | 34,160–51,272 |
