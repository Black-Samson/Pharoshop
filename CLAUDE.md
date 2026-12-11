# PharoShop — project brief for Claude Code

Read this file fully before doing anything in this repo. It is the source of truth
for what we are building, the challenge rules, and how we work.
**`docs/CHALLENGE.md` holds the official rules. If this file conflicts with it, the rules win.**
Research findings and their sources are in `docs/RESEARCH.md`.

## Who you are working with

- The owner (Odefunso, GitHub: Black-Samson) is **not a coder**. He builds by prompting you.
- After every task, explain **in 3–6 short plain-language bullets** what you did, why,
  and what he should check. No jargon without a one-line explanation.
- When you need him to do something by hand (faucet, wallet, paste a key into `.env`),
  give numbered steps, one action per step.
- Environment: Windows + **WSL2 Ubuntu** (run everything inside WSL), Node via nvm,
  Foundry for Solidity. Free-tier tools only.

## Deadline and scope

- Official campaign: 7–17 Dec 2026, with submissions closing before the review days.
  **Our internal deadline is 14 Dec 2026.** Everything must be submitted by then.
- Priority order:
  1. contract + tests
  2. boundary-verification script + on-chain evidence
  3. README + fee-attribution write-up
  4. small SDK
  5. small web app
- **Vault not funded (decided 10 Dec 2026).** We won't get the ~20 PHRS our own vault needs.
  The only PHRS is A/B/C's diagnostic balance (~0.02 each). So, as the starter kit allows:
  - `PharoShopSponsor` is tested locally (89 tests), **deployed** to Atlantic, and its
    `willPay` decisions are shown on chain by **calling it directly** (normal txs, the sender
    pays its own gas). It is ready to sponsor live as soon as a vault is funded.
  - The required real 0x53 boundary receipts and B's control go through **ChallengeSponsor**.
  - The budget, order and safety rules are in `docs/ONCHAIN_PLAN.md`. Nothing is sent
    without the owner's OK.
- **Cut scope:**
  - Gas refund ("fair accounting"): **not built.** The on-chain probe needs PHRS we don't
    have, so we use the fallback (worst-case reservation, below).
  - Web app: one customer pay page + one small shop page. No live proof page, no extra
    screens. The currency selector only if there is time left on 13 Dec.

## What PharoShop is

A **shop-pays-gas checkout** on Pharos Atlantic Testnet using Pharos **native sponsored
transactions (type 0x53)**.

- A shop registers once in our sponsor contract, which holds a funded SponsorRegistry vault.
- The shop gives each customer a **shop-signed voucher** (a "pass"). The customer
  **activates once** with that shop using it.
- After that, the customer pays the shop in **test USDC** and **never pays gas**. The
  sponsor contract pays the gas, and we prove it from receipts and balances.
- **On-chain quota protection** (all enforced in `willPay`):
  1. identity: the shop-signed voucher in `payerData` must be for `msg.sender`
  2. per customer: max N sponsored actions per day per shop (default 5)
  3. per shop: daily gas budget; one shop cannot drain another shop's budget
  4. scope: only `activate` / `pay` on our contract, value 0, gasLimit ≤ cap
  5. (optional) fair accounting: unused gas reservation credited back to the shop

Target audience story: small shops in Africa (e.g. a Lagos provisions store) whose
customers should never have to buy a gas token to pay.

## The challenge (official rules: `docs/CHALLENGE.md`)

- **Track 1: Custom willPay Policy Contract.** `PharoShopSponsor` is the reusable
  policy. The PharoShop app (SDK + small web page) is the reusable demo of how to use it.
- **Official review criteria** (no published weights):
  1. **Practical engineering value**: does it solve a useful problem, and can others reuse it?
  2. **Boundary verification**: do tests show the required behaviour with clear on-chain evidence?
  3. **Reproducibility**: can another developer follow the instructions and get the same results?
  Reviewers **reproduce entries with fresh accounts**.
- **Required for every track:** a boundary-verification script, confirmed on-chain
  receipts for at least two boundary cases (**we do at least three**), and a successful
  **Account B control transaction**.
- **What to submit:**
  - reusable source
  - README
  - verification scripts + exact commands
  - **initial account and quota snapshots**
  - confirmed tx hashes on the explorer, including B's control
  - a **brief fee-attribution write-up** using balances, receipts and settlement evidence
  - no keys
- **Earns no credit:** transaction farming, **creating extra wallets**, or an unchanged
  starter example.
- Test only our own contracts and our assigned accounts. Never test against official
  production payers (FaucetSponsor / TargetedSponsor) or anyone else's accounts.
  **ChallengeSponsor** (`0xfa21…431B`) is the organizers' quota-exercise sponsor that holds the
  A/B/C budgets (starter kit), so the 0x53 boundary cases use it. The rules' table calls
  `0x78e4…dA66` (TargetedSponsor) the "core challenge sponsor", but it has no per-sender quota
  and the kit says it isn't used for A/B/C. The README states this mismatch.
- Gas token on Atlantic is **PHRS**. Rewards are paid in PROS (mainnet token).

## Accounts (no extra wallets)

Only these keys exist. All scripts read them from `.env` so reviewers can rerun
everything with **fresh accounts** by swapping the values.

| Key in `.env` | Role in PharoShop | Notes |
|---|---|---|
| `OWNER_PRIVATE_KEY` | **Signs vouchers off-chain** (free). Its address is the payout and pass signer of Shop A and Shop B. Would fund/manage the vault if PHRS arrives | The owner's own wallet. Holds 0 PHRS, not activated, **sends nothing** |
| `ACCOUNT_A_PRIVATE_KEY` | **Customer with quota.** Holds a pass for both shops. Used for its own wrong-target / gas-cap / value / shop-budget boundary tests, and on ChallengeSponsor (0.02 PHRS budget) | Assigned by organizers, pre-activated, small diagnostic PHRS |
| `ACCOUNT_B_PRIVATE_KEY` | **Control customer.** Sends exactly one clean sponsored tx, last (ChallengeSponsor, 0.01 PHRS budget) | Assigned; keep it clean: no negative tests, no other txs |
| `ACCOUNT_C_PRIVATE_KEY` | **Zero-quota stranger** (no ChallengeSponsor budget, never given a pass). Tries to use A's identity/pass. **Also deploys `PharoShopSponsor` and is its operator**, because it has the most spare PHRS and that role doesn't affect its stranger tests | Assigned; its diagnostic PHRS pays for the deploy and its own declined txs |

- Shop A and Shop B are two shops in our contract. C registers them (as operator and shop
  owner). Passes are signed by the owner key, so C can't sign itself a pass. Payout addresses
  are just addresses (no extra keys).
- Assigned accounts are already activated (they exist on chain), so the 80004 trap
  doesn't hit them. For real-world customers, the README documents the onboarding touch
  (see Design). We do **not** create new wallets to demonstrate it.

## Technical facts (verified in Phase 0, see `docs/RESEARCH.md`)

- Chain ID **688689**, gas token **PHRS**, base fee fixed at **1 gwei**.
- RPC: `https://atlantic.dplabs-internal.com` (500 req / 5 min; a ZAN/Alchemy URL in
  `.env` is recommended). Explorer: `https://atlantic.pharosscan.xyz`.
- SponsorRegistry `0x6971878D08a820dCd2ac83a879752788aDE4F6C5`. Exit is full-balance only,
  with a 256-block delay. `setMaxGasPrice` must be called before `lock`.
- `willPay(PaymentContext)` selector / ERC-165 id **`0x1e0cf379`**, called by the node with
  `msg.sender = sender`.
  - Context: `(chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas, calls, payerData)`.
  - Writes are kept only when it returns canonical `true`, and then kept even if the body
    reverts.
- A contract payer must pass the registry's ERC-165 probes before `lock`:
  `0x01ffc9a7 → true`, `0xffffffff → false`, `0x1e0cf379 → true`.
- **Water level** = 1000 × 20,000,000 × vault cap. At a 1 gwei cap, **≥ 20 PHRS** must be
  locked, or every 0x53 naming us is refused before inclusion (declines too).
  - Keep the cap at 1 gwei.
  - Sign sponsored txs with `maxFeePerGas = 1 gwei`, priority 0.
- **Never-seen account → `80004 INVALID_ACCOUNT_ADDRESS`** (reproduced by us). Receiving
  only USDC does not create the account; receiving native PHRS does.
- **A declined sponsorship is included and the sender pays** (rules §2: "A rejected
  transaction that is included on-chain may charge gas to the sender"). An app-level revert
  after approval is paid by the sponsor and still uses quota.
- `eth_call` uses base fee 0 unless legacy `gasPrice` is passed. Preflight must pass
  `gasPrice = maxFeePerGas`.
- viem/ethers can't send 0x53. We RLP-encode it ourselves (`r`/`s` as minimal integers,
  `yParity` 0/1).
- Writes in `willPay` serialize txs that touch the same slot. Per-customer slots are free;
  a per-shop budget slot serializes one shop's customers, which is acceptable here.
- Vault funding for a self-deployed sponsor: the rules are silent and we won't get PHRS, so
  our vault stays unfunded (see "Deadline and scope").
- **ChallengeSponsor** `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` (read 10 Dec 2026): exactly
  one call to ReferenceApp `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`, selector `run(uint256)`
  `0xa444f5e9`, value 0, `gasLimit ≤ 300,000`. Reserves `gasLimit × maxFeePerGas` from the
  sender's own `remainingBudgetWei`, emits `QuotaReserved`, has a view `checkPayment(ctx)`. It
  ignores `payerData`. `run(0)` reverts `ZeroInput` (app revert after approval). Vault ≈ 410
  PHRS at a 20 gwei cap.
- Atlantic runs Cancun opcodes (PUSH0, MCOPY, TSTORE); `SELFDESTRUCT` and `CALLCODE` are
  not supported.

## Payment coin

- **Circle test USDC** on Atlantic: `0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B`.
  - Verified on chain: symbol `USDC`, 6 decimals, EIP-712 domain (`USDC`, version `2`).
  - **EIP-2612 `permit` and EIP-3009 `transferWithAuthorization` are both supported.**
  - Faucet: faucet.circle.com → USDC → Pharos Testnet.
  - Do not use the other "TEST USDC" (`0xB691…6A2c`).
- Prices are set in USDC. An optional currency display (USD, EUR, GBP, NGN, KES) is
  approximate and display-only (open.er-api.com, 1 USDC ≈ 1 USD), with source and time
  shown. It never affects payment.

## Design

Contract `PharoShopSponsor` is both the **policy (`willPay`)** and the **app contract**.

- `registerShop(name, payout, signer, dailyGasBudget, perCustomerDailyLimit)`, shop owner.
  `signer` signs vouchers (defaults to the owner).
- Vault: owner functions wrap the registry: `fundVault` (lock), `setVaultMaxGasPrice`,
  `requestVaultWithdrawal`, `claimVaultWithdrawal`. Plus ERC-165 as above.
- **Shop-signed voucher ("pass")** carried in `payerData`:
  - EIP-712 `Pass(uint256 shopId, address customer, uint64 validUntil)`, signed by the
    shop's `signer`.
  - `payerData = abi.encode(shopId, validUntil, signature)`.
  - `willPay` recovers the signer and requires `customer == msg.sender`. So C presenting
    A's voucher is refused (boundary A, "identity through payerData").
  - The sender's 0x53 signature covers `payerData`, so it can't be swapped in transit.
  - Shops can revoke one customer, or rotate `signer` to revoke all vouchers.
- **Onboarding (real-world customers):** the shop hands over the voucher (QR). If the
  customer's address has never held PHRS, the shop first sends a 1-wei "touch" so the
  account exists (80004 rule). README explains this honestly. Assigned A/B/C don't need it.
- **Activate once:** sponsored 0x53 → `activate(shopId, allowance, permitDeadline, v, r, s)`.
  Records the customer for that shop and sets a customer-chosen USDC allowance via `permit`.
  Activation counts as one of the customer's daily sponsored actions.
- Only the operator (contract owner) registers shops and sets their budgets and limits,
  because every shop spends the operator's vault.
- **Run gasless afterwards:** sponsored 0x53 → `pay(shopId, amount, orderId)` →
  `transferFrom(customer → shop payout)`, emits `Paid(shopId, customer, amount, orderId)`.
- `willPay` checks, in order (return `false` with a readable reason via a view twin
  `checkPayment(ctx)` for previews):
  1. `ctx.sender == msg.sender`
  2. chain
  3. exactly one call
  4. target is this contract
  5. value == 0
  6. selector is `activate` (only if not yet activated) or `pay` (only if activated)
  7. shop exists and is not paused
  8. valid voucher for this shop and sender
  9. `gasLimit ≤ cap`
  10. `maxFeePerGas ≤ cap`
  11. customer under daily limit
  12. shop daily budget covers `gasLimit × maxFeePerGas`

  If all pass, it reserves that worst case and emits `Sponsored(shopId, customer, nonce,
  reservedWei)`. Daily windows use `block.timestamp / 1 days`. A rollover only makes
  limits looser, so a preview "yes" never becomes "no" because of it.
- **Gas refund (optional, timeboxed):** first deploy a tiny probe contract and check on
  Atlantic that inside a 0x53 body `tx.gasprice` is the effective price and `gasleft()`
  tracks the tx gas limit.
  - If yes: `pay`/`activate` credit back `reservation − (gasLimit − gasleft() + epilogue)
    × tx.gasprice`. The charge is never below the real cost. The reservation must be made
    in the same block, and a reverted body keeps the worst-case charge.
  - If no, or it takes too long: worst-case reservation with a tight gas cap (estimate ×
    1.2). README explains the gap.
- Owner/shop controls: pause shop, change limits, revoke customer, rotate signer.
- Custom errors / reason codes with clear names (`NotActivated`, `BadVoucher`,
  `DailyLimitReached`, `ShopBudgetExhausted`, `TargetNotAllowed`, `GasLimitTooHigh`,
  `ValueNotAllowed`, …).
- SDK must **preflight before every send**:
  - activation (`eth_getProof.isExist`)
  - vault ≥ water level, no pending exit, fee ≤ cap
  - `eth_call` of `willPay` from the real sender with `gasPrice = maxFeePerGas`

  It refuses to broadcast a request that will be declined. Only the boundary script may
  force-send declines, with A or C.

## Proof we must produce (boundary verification)

> **Current plan (vault unfunded): `docs/ONCHAIN_PLAN.md`.** It replaces steps 1–8 below:
> deploy our contract from C, exercise its `willPay` directly (P-steps), run the real 0x53
> boundaries through ChallengeSponsor with A and C (S-steps), then B's control last. Steps 0,
> 9 and 10 still apply, with ChallengeSponsor's vault as the settlement record. Steps 1–8 below
> are the design for when our vault is funded.

`scripts/verify-boundaries` (one command, reads all accounts and addresses from `.env`)
runs on Atlantic and writes `proof/PROOF.md` + `proof/proof.json`. A reviewer must be able
to put fresh A/B/C keys in `.env` and rerun it.

0. **Snapshot before testing:**
   - for A/B/C: PHRS balance, nonce, `isExist`, USDC balance
   - our per-customer counters and both shops' budgets
   - vault locked balance / cap / pending exit
   - block number

   Saved as `proof/snapshot-before.json`.
1. **Setup:** deploy (or reuse), register Shop A and Shop B, fund vault, owner signs
   vouchers for A and B.
2. **A activates** (sponsored), then **A pays 3 times** (sponsored).
3. **Boundary: identity.** C sends a sponsored `pay`/`activate` carrying **A's voucher** in
   `payerData` → declined.
4. **Boundary: call isolation.** A names our sponsor as payer but calls a different target
   (e.g. USDC `transfer`) or a non-allowed selector → declined.
5. **Boundary: caps.** A sends with `gasLimit` above the cap, or with nonzero `value` →
   declined.
6. **Boundary: quota.** A exceeds its daily limit at Shop A → declined.
7. **Boundary: shop isolation.** Shop B's budget is exhausted → A's request at Shop B is
   declined while Shop A still works.
8. **Account B control:** after all of the above, B activates and makes one clean
   sponsored payment → succeeds. This shows that B's quota was untouched.
9. **Fee attribution** (`proof/FEE_ATTRIBUTION.md`), for every tx:
   - sender PHRS balance at block N−1 vs N
   - receipt `status`, `gasUsed`, `effectiveGasPrice`
   - our `Sponsored` event (approved or not)
   - vault locked balance N−1 vs N, reconciled against **all** sponsored txs naming our
     payer in block N (settlement record)

   The write-up states who paid each fee:
   - **approved:** sender delta = 0, vault paid `gasUsed × price`
   - **declined:** sender paid, vault and quotas unchanged
   - **app revert after approval:** vault paid, quota used

   "The customer never pays gas" is proved by **sender balance deltas of 0 on every
   approved tx**, not by the customer holding 0 PHRS. The vault delta alone is never used
   as proof.
10. **Snapshot after** + quota reconciliation: on-chain counters match the receipts (and, if
    the gas refund is on, the charged amount ≥ `gasUsed × price` within a small bound).

Also `scripts/verify-proof` re-reads every hash in `proof/proof.json` from chain and checks
the claims. No repeated or padding transactions: each tx in the proof exists to show one
behaviour (no farming).

## Repo layout

```
contracts/        Foundry project (src/, test/, script/)
sdk/              TypeScript SDK: build/sign 0x53, preflight(), activate(), pay(), quota reads
scripts/          verify-boundaries, verify-proof, deploy helpers
web/              customer pay page + small shop page (Vite + React + TS)
proof/            PROOF.md, proof.json, FEE_ATTRIBUTION.md, snapshots (generated)
docs/             CHALLENGE.md, RESEARCH.md, DESIGN.md, ARCHITECTURE.md
```

## How we work

- **Small, conventional commits** (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), one logical
  change each. Many small commits are preferred over a few big ones.
- Detailed README in the style of a polished open-source repo:
  - what it is, and why
  - proof table with explorer links
  - architecture diagram
  - quickstart + exact reproduce commands
  - how to reuse the contract/SDK
  - limitations
  - expected protocol behaviour vs real discrepancies, kept clearly apart
- **Never commit secrets.** Keys live only in `.env` (gitignored); keep `.env.example`
  updated with every key/address name scripts read. Testnet keys only. Never print
  private keys in output.
- **No extra wallets, no transaction farming.** Only the four keys above.
- Don't invent facts about Pharos. If something is unclear, check the spec, read the
  chain, or ask the owner. Write findings into `docs/RESEARCH.md`.
- Tests before deploy: unit + fuzz tests for every willPay rule.
- UI must follow `docs/DESIGN.md`.
