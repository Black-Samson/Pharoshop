# On-chain proof plan (PHRS budget)

Status: **carried out on 11 Dec 2026 (blocks 34393087–34394324, 07:39–07:55 UTC)** (approved by the owner, run stage by stage). Results: `proof/PROOF.md` and `proof/FEE_ATTRIBUTION.md`.

## Why this plan

We will not get the ~20 PHRS that a self-deployed sponsor's vault needs (the water level at a
1 gwei cap, see `docs/RESEARCH.md` §2 #10). Without it, the node refuses every 0x53 that names
`PharoShopSponsor` as payer before inclusion, so **our own contract can't sponsor anything live.**

The only PHRS we have is the diagnostic balance of the assigned accounts A, B and C
(0.019979 PHRS each, block 34,389,465). The starter kit allows exactly this route: "test your
policy locally and meet the on-chain requirement against ChallengeSponsor". So the proof has
two parts:

1. **PharoShopSponsor, deployed and exercised directly.** Its `willPay` runs on Atlantic in
   ordinary transactions (sender pays its own gas). This shows the real deployed policy's
   decisions and the quota writes it keeps. It is **not** a sponsored transaction, and the
   proof says so.
2. **Real 0x53 boundary cases through ChallengeSponsor**, the organizers' quota-exercise
   sponsor, where A and B have budgets and C has none. Then B's clean control, last.

### Which sponsor, and why it isn't the "core challenge sponsor" in the rules

The rules' resource table names `0x78e4…dA66` (TargetedSponsor) as "core challenge sponsor".
The starter kit says TargetedSponsor is "not used for the A/B/C exercises" and has no per-sender
quota, while ChallengeSponsor `0xfa21…431B` holds the A/B/C budgets. The chain agrees:

| Read at block 34,389,465 | Value |
|---|---|
| ChallengeSponsor `paused` | false |
| Policy | one call, to ReferenceApp `0x8C8b…0983`, selector `run(uint256)` `0xa444f5e9`, value 0, `gasLimit ≤ 300,000` |
| Reservation per approval | `gasLimit × maxFeePerGas`, from the sender's own budget |
| Vault | 409.996 PHRS locked, cap 20 gwei, no pending exit |
| A budget (`remainingBudgetWei`) | 0.02 PHRS, granted |
| B budget | 0.01 PHRS, granted |
| C budget | 0, never granted |

So we use ChallengeSponsor, and the README states this mismatch with the rules' table openly.
We never send through TargetedSponsor. FaucetSponsor is used only for the official Step 1 warmup the rules ask for (2 transactions from C, `proof/WARMUP.md`).

**ChallengeSponsor ignores `payerData`.** "C claims A's identity through payerData" is still a
valid boundary there: C attaches a claim to be A, and the sponsor declines because budgets are
keyed by the real sender (C has none). The stronger version, where a forged identity inside a
signed voucher is detected, is shown on our own contract (step P5).

## Prices used

- Every transaction is signed at `maxFeePerGas = 1 gwei`, priority 0 (Atlantic base fee is a
  fixed 1 gwei), so **1,000,000 gas = 0.001 PHRS**.
- Deploy gas is **measured**: `eth_estimateGas` from C's address on Atlantic returned
  **4,204,392 gas** (initcode 16,607 bytes).
- Other gas figures are Foundry measurements plus intrinsic and calldata costs, rounded up.
- **Declined 0x53 transactions are budgeted at their full gas limit** (worst case). The kit says
  the sender pays only the gas used up to the decline (expected ≈ 30–50k gas), so real costs
  should be lower. The first real decline gives the exact number.

## Budget table

`Plan` is what we budget (estimate × 1.2, or the full gas limit for declines). Amounts in PHRS.

### Account C: deployer/operator of our contract, and the zero-quota stranger

| # | Action | Kind | Who pays the gas | Gas (est.) | Plan |
|---|---|---|---|---|---|
| P1 | Deploy `PharoShopSponsor` (operator = C) | normal tx | C | 4,204,392 (measured) | 0.0051 |
| P2 | `registerShop` Shop A: payout and pass signer = owner address, limit 5/day | normal tx | C | ~150,000 | 0.0002 |
| P3 | `registerShop` Shop B: budget = exactly one 200k-gas request per day | normal tx | C | ~150,000 | 0.0002 |
| P5 | Direct `willPay` as C, carrying **A's pass** → refused `BadVoucher` | normal tx | C | ~80,000 | 0.0001 |
| S2 | **Boundary: identity.** 0x53 `run(1)` via ChallengeSponsor, `payerData` claims to be A → declined | 0x53, declined | C | ≤ 100,000 (gas limit) | 0.0001 |
| | **Total** | | | | **0.0057** |
| | **Left afterwards** (start 0.019979) | | | | **≥ 0.0142** (71 %) |

### Account A: customer with quota (boundary tests)

| # | Action | Kind | Who pays the gas | Gas (est.) | Plan |
|---|---|---|---|---|---|
| P4 | Direct `willPay`: `activate` at Shop A with own pass → **approved**, `Sponsored` event, counters +1 | normal tx | A | ~140,000 | 0.00017 |
| P6 | Direct `willPay`: call targets USDC `transfer` → refused `TargetNotAllowed` | normal tx | A | ~80,000 | 0.0001 |
| P7 | Direct `willPay`: context `gasLimit` 300,001 → refused `GasLimitTooHigh` | normal tx | A | ~80,000 | 0.0001 |
| P8 | Direct `willPay`: `activate` at Shop B → **approved**, Shop B's whole day budget reserved | normal tx | A | ~140,000 | 0.00017 |
| P9 | Direct `willPay`: `activate` at Shop B again → refused `ShopBudgetExhausted` | normal tx | A | ~80,000 | 0.0001 |
| P10 | Direct `willPay`: `activate` at Shop A again → **approved** (Shop A unaffected by Shop B) | normal tx | A | ~140,000 | 0.00017 |
| S1 | 0x53 `run(1)` via ChallengeSponsor → approved (baseline) | 0x53, approved | **ChallengeSponsor** | ~60,000 | 0 |
| S3 | **Boundary: call isolation.** 0x53 calls ReferenceApp `ping()` (wrong selector) → declined | 0x53, declined | A | ≤ 100,000 (gas limit) | 0.0001 |
| S4 | **Boundary: gas cap.** 0x53 `run(1)` with `gasLimit` 300,001 → declined | 0x53, declined | A | ≤ 300,001 (gas limit) | 0.0003 |
| S5 | **Boundary: value.** 0x53 `run(1)` with value 1 wei → declined | 0x53, declined | A | ≤ 100,000 (gas limit) | 0.0001 |
| S6 | 0x53 `run(0)` → approved, then ReferenceApp reverts (`ZeroInput`) | 0x53, app revert | **ChallengeSponsor** | ~60,000 | 0 |
| | **Total** | | | | **0.0014** |
| | **Left afterwards** (start 0.019979) | | | | **≥ 0.0185** (93 %) |

### Account B: control (kept clean)

| # | Action | Kind | Who pays the gas | Gas (est.) | Plan |
|---|---|---|---|---|---|
| S7 | **Control, last.** 0x53 `run(1)` via ChallengeSponsor → approved | 0x53, approved | **ChallengeSponsor** | ~60,000 | 0 |
| | **Left afterwards** | | | | **0.019979** (100 %) |

B sends nothing else: no negative tests, no direct calls to our contract. If B's preview isn't
"Approved", the script stops and doesn't send.

### Owner wallet

Holds 0 PHRS, is not activated, and **sends nothing**. Its key only **signs passes off-chain**
(EIP-712, free), and its address is Shop A's and Shop B's payout. So C, the operator, can't
sign a pass for itself with the shop's signer.

### ChallengeSponsor quota used (not PHRS)

| Account | Before | Used | After |
|---|---|---|---|
| A | 0.02 | S1 + S6: 2 × (100,000 gas limit × 1 gwei) = 0.0002 | 0.0198 |
| B | 0.01 | S7: 0.0001 | 0.0099 |
| C | 0 | 0 (declines don't reserve) | 0 |

**Total spend across all three accounts: about 0.0071 PHRS worst case, out of 0.0599.**

## Order of execution

Free reads (`eth_call`, `eth_getProof`, balances) cost nothing and are used before every send.

1. **Snapshot before** (free): A/B/C PHRS, nonce, `isExist`, USDC; ChallengeSponsor budgets of
   A/B/C, `paused`, and vault status; block number → `proof/snapshots/before-proof.json`.
2. **Our contract:** P1 → P2 → P3. Then a **free preview table**: `checkPayment` for one
   allowed and one refused case of each of the 12 rules, read at a stated block from the real
   sender. Then P4 → P5 → P6 → P7 → P8 → P9 → P10.
3. **ChallengeSponsor 0x53:** for each step, a free `checkPayment` preview first; then
   S1 → S2 → S3 → S4 → S5 → S6.
4. **B's control, last:** S7.
5. **Snapshot after**, the fee-attribution report and `verify-proof` (all free).

## How to run it (one stage at a time, with a pause after each)

Each stage is a separate command. Without `--broadcast` it's a dry run (free reads and previews
only). A stage refuses to broadcast until the one before it is complete.

```bash
npm run build:contracts                                   # compile PharoShopSponsor
npm run rehearse                                          # stages deploy + direct on a throwaway local chain
npm run verify -- --stage deploy                          # dry run on Atlantic
npm run verify -- --stage deploy --broadcast              # P1–P3   → pause, check the explorer
npm run verify -- --stage direct --broadcast              # P4–P10 + 12-rule preview table → pause
npm run verify -- --stage boundaries --broadcast          # S1–S6   → pause
npm run verify -- --stage control --broadcast             # S7, Account B, last → pause
npm run verify -- --stage report                          # free: after-snapshot, reconciliation, fee attribution
```

The run ends with the **after snapshot** (`proof/snapshots/after-proof.json`), the quota
reconciliation and **`proof/FEE_ATTRIBUTION.md`**: who paid each fee, from receipts and sender
balances at N−1 and N, with the vault change as the settlement record.

ChallengeSponsor quota check before sending (block 34,390,313): A has 0.02 and needs 0.0002 for
its 2 approvals (1 %); B has 0.01 and needs 0.0001 (1 %). Not tight.

## Safety rules the script enforces

- Before each send, the free preview must match what the step expects. Otherwise **stop**.
- Each account keeps a **floor of 0.01 PHRS**. If a send could take it below that, stop.
- If a decline costs more than its planned worst case, stop and report.
- B is only ever sent S7, and only if its preview is "Approved".
- One transaction per behaviour. No retries that change the proof. If a send fails at the RPC
  (for example the rate limit), wait and resend the **same signed bytes**.

## What each kind of evidence proves (kept honest)

| Evidence | Proves | Does not prove |
|---|---|---|
| P-steps (direct `willPay` on our deployed contract) | The deployed policy's real decisions on chain. Approvals write counters and emit `Sponsored`; refusals write nothing (no event, counters unchanged, and `checkPayment` at that block gives the reason). | Gas sponsorship by our contract. The sender pays its own gas in these, because they are normal transactions. |
| S-steps (0x53 through ChallengeSponsor) | Who pays the fee in each case: approved (sender delta 0), declined (sender pays, quota unchanged), app revert after approval (sponsor pays, quota used). B's quota stays intact until its own control. | Anything about PharoShopSponsor's own rules. |
| Unit, fuzz and invariant tests (89 passing) | All 12 rules, including daily limit and shop isolation, under random inputs. | On-chain behaviour by themselves. |

A refused direct `willPay` call shows **receipt status 1**: the function ran and returned
`false`. That is the expected behaviour of a normal call, not a discrepancy.

## Fee attribution (`proof/FEE_ATTRIBUTION.md`)

For every transaction, at block N:

- sender PHRS at N−1 and N
- receipt `status`, `gasUsed`, `effectiveGasPrice`
- the sponsor's event (`QuotaReserved` for ChallengeSponsor, `Sponsored` for ours), present or not
- for 0x53: ChallengeSponsor's vault locked balance at N−1 and N, reconciled against all 0x53
  transactions naming it in block N (other entrants share this vault, so the vault delta alone
  is never used as proof)

## For reviewers rerunning with fresh accounts

- The same script works with any fresh A/B/C.
- With `DEPLOY=1` it deploys a fresh `PharoShopSponsor` from the fresh C (about 0.0055 PHRS),
  because only the deployer can register shops.
- Without it, it reuses ours and runs only the ChallengeSponsor steps and the free previews.
- `OWNER_PRIVATE_KEY` can be any key: it only signs passes off-chain and needs no PHRS.

## Once a vault is funded

Nothing in the contract changes. The operator calls `setVaultMaxGasPrice(1 gwei)` and then
`fundVault` with ≥ 20 PHRS. The same boundary steps then run as real 0x53 transactions naming
`PharoShopSponsor` as payer, with the customer's balance unchanged on every approved one.
