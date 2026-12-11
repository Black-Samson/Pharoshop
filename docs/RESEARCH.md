# Phase 0 research — Pharos sponsored transactions (0x53)

Researched 9 Dec 2026. Network: Pharos Atlantic Testnet, client version **v0.19.0** (the
version the starter kit names). Each fact is tagged by where it came from:

- **[spec]**: official proposal, `PharosNetwork/pharos-proposal` → [`proposals/sponsored_transaction.md`](https://github.com/PharosNetwork/pharos-proposal/blob/main/proposals/sponsored_transaction.md) (commit `64682a4`, 27 Oct 2026)
- **[kit]**: challenge starter kit, [`code-tsao/pharos-sponsored-tx-challenge-starter-kit`](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit): its README, [`docs/SPONSOR_POLICY_NOTES.md`](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit/blob/main/docs/SPONSOR_POLICY_NOTES.md), [`skills/pharos-sponsored-tx/SKILL.md`](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit/blob/main/skills/pharos-sponsored-tx/SKILL.md) and [`config.atlantic.json`](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit/blob/main/config.atlantic.json). The kit's README tells participants to apply "to the organizer" for funding and points to "the Challenge Guide", so it reads as the organizer's kit. It sits on a personal GitHub account, though, so treat it as official-but-unconfirmed.
- **[chain]**: read by us from the Atlantic RPC on 9 Dec 2026 (block ≈ 34,259,408)
- **[community]**: other entrants, not authoritative: [TriplePlayLabs/pharos-gasless](https://github.com/TriplePlayLabs/pharos-gasless) ("Findings" section) and [mevlanayalcin/pharos-gasless-guard](https://github.com/mevlanayalcin/pharos-gasless-guard)

> **The official rules page (Notion) could not be read.** It only renders with JavaScript.
> `docs/CHALLENGE.md` still has "(paste here)". Everything below about rules comes from the
> kit and the X post, not the official page.

---

## 1. Network facts

| Item | Value | Source |
|---|---|---|
| Chain ID | `688689` | [chain] `eth_chainId` |
| Public RPC | `https://atlantic.dplabs-internal.com` (500 requests / 5 min, max 64 pending per sender) | [kit] config.atlantic.json; [chain] used for every read below |
| Explorer | https://atlantic.pharosscan.xyz | [kit] |
| SponsorRegistry | [`0x6971878D08a820dCd2ac83a879752788aDE4F6C5`](https://atlantic.pharosscan.xyz/address/0x6971878D08a820dCd2ac83a879752788aDE4F6C5) (has code, 268-byte proxy) | [kit] + [chain] |
| FaucetSponsor (warmup) | [`0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`](https://atlantic.pharosscan.xyz/address/0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356): vault ≈ 999.99 locked, cap 20 gwei | [kit] + [chain] |
| TargetedSponsor | [`0x78e4F60a08118F57b63f063bAC296cC38a4adA66`](https://atlantic.pharosscan.xyz/address/0x78e4F60a08118F57b63f063bAC296cC38a4adA66): vault ≈ 1000 locked, cap 20 gwei | [kit] + [chain] |
| ChallengeSponsor (organizer's quota exercises) | [`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`](https://atlantic.pharosscan.xyz/address/0xfa219F1493D5ee63cEbC266327E40F0A299D431B): vault ≈ 410 locked, cap 20 gwei | [kit] + [chain] |
| ReferenceApp | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` | [kit] |
| Base fee | **1 gwei**, fixed on every block we looked at | [chain] `baseFeePerGas`; [community] |
| `eth_gasPrice` | 10 gwei. This is a suggestion; 1 gwei is enough to be included | [chain]; [community] got txs in at 1 gwei |
| Block gas limit | 1,000,000,000 | [chain] |
| Withdraw delay | 256 blocks | [chain] `getWithdrawDelayBlocks()` |
| Native token symbol | **Conflict.** CLAUDE.md and community entries say **PHRS**. The kit (config + SKILL) says **PROS**. The chain does not report a symbol. | unresolved: the official rules page should settle it |

### SponsorRegistry interface (as used by the kit; the proxy implementation is not verified)

```solidity
function lock() external payable;
function lockFor(address payer) external payable;
function setMaxGasPrice(uint256 maxGasPrice) external;   // call BEFORE lock; raises the water level
function withdraw(uint256 amount) external;              // must equal the FULL locked balance
function claim() external;                               // after getWithdrawDelayBlocks() (256)
function lockedBalanceOf(address payer) external view returns (uint256);
function maxGasPriceOf(address payer) external view returns (uint256);
function withdrawalOf(address payer) external view returns (uint256 amount, uint256 readyBlock);
function getWithdrawDelayBlocks() external view returns (uint256);
```

`lockedBalanceOf`, `maxGasPriceOf`, `withdrawalOf` and `getWithdrawDelayBlocks` all answered
correctly on chain [chain]. Per [spec], `lock`/`lockFor` on a **contract** payer first runs
three ERC-165 probes (30,000 gas each, STATICCALL): `supportsInterface(0x01ffc9a7) == true`,
`supportsInterface(0xffffffff) == false`, `supportsInterface(0x1e0cf379) == true`. Otherwise
the deposit reverts. **PharoShopSponsor must implement ERC-165 exactly like this.**

### willPay / PaymentContext (exact)

```solidity
struct Call { address to; uint256 value; bytes data; }

struct PaymentContext {
    uint256 chainId;
    address sender;
    uint64  nonce;
    uint64  gasLimit;
    uint256 maxFeePerGas;
    uint256 maxPriorityFeePerGas;   // kit names it effectivePriorityFeePerGas; ABI type is identical
    Call[]  calls;
    bytes   payerData;
}

function willPay(PaymentContext calldata ctx) external returns (bool);
// selector = ERC-165 id = 0x1e0cf379
// willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))
```

We computed the selector ourselves with viem: `0x1e0cf379` ✔ [chain/offline].

---

## 2. Every "Technical fact" in CLAUDE.md, checked

> `CLAUDE.md` was our internal project brief (kept locally, not in the repository). Its verified facts are summarised in the README and in this file.

| # | Claim in CLAUDE.md | Verdict | Evidence |
|---|---|---|---|
| 1 | Chain ID 688689 | **Confirmed** | [chain] |
| 2 | Gas token PHRS (PROS is mainnet) | **Unclear** | Kit calls the Atlantic token **PROS**; community calls it PHRS. Doesn't affect code (the native coin has 18 decimals either way), only UI labels. |
| 3 | 0x53 is not ERC-4337 and not EIP-7702; sender stays `msg.sender` and pays `value`; payer funds gas from a SponsorRegistry vault | **Confirmed** | [spec] Abstract, "Gas accounting". The sender may carry EIP-7702 delegation code; 0x53 is not 7702 itself. |
| 4 | Contract payer gets `willPay(PaymentContext)` called with sender as caller; selector / ERC-165 id `0x1e0cf379` | **Confirmed** | [spec] "Transaction authorization": non-static call, caller = sender, value 0, depth 1. Selector recomputed by us. |
| 5 | PaymentContext order `(chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas, calls, payerData)` | **Confirmed** | [spec] struct. Kit renames field 6 `effectivePriorityFeePerGas` (same type, same ABI). |
| 6 | Starter kit mislabels field 4 as `contextFlags` | **Corrected (outdated)** | The current kit says `uint64 gasLimit`. An older version apparently said `contextFlags` [community]. Field 4 is the gas limit. |
| 7 | Sender digest `keccak256(0x53 ‖ rlp(first 11 fields))` | **Confirmed** | [spec]: `chain_id, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit, to, value, data, access_list, payer, payer_data`. Our own throwaway 0x53 encoded this way decoded and recovered fine on Atlantic (it failed only on the account check, see #9). |
| 8 | EOA payer data is 65 bytes `r‖s‖yParity` | **Confirmed** | [spec]. Not relevant to us: our payer is a contract, so `payerData` is free-form (we'll send `0x`). Note: the kit's SKILL puts `to, value, data` in the EOA payer digest, but the spec does not. The two disagree; it doesn't matter to us. |
| 9 | Never-seen account → refused at admission, `errcode 80004, INVALID_ACCOUNT_ADDRESS` | **Confirmed (reproduced by us)** | We signed a 0x53 from a brand-new throwaway key naming FaucetSponsor: RPC answered `{"code":-32600,"message":"errcode: 80004, errmsg: INVALID_ACCOUNT_ADDRESS"}`. Not in the spec; it's an Atlantic v0.19.0 rule [kit]. |
| 10 | Node refuses 0x53 naming a payer below the water level | **Confirmed + quantified** | [spec] `W = M × G × P` (M = max txs per block, G = max gas per tx, P = vault `max_gasprice`). Atlantic: M = 1000, G = 20,000,000 → **W = 20 native tokens at a 1 gwei cap**, 200 at 10 gwei, 400 at 20 gwei. ChallengeSponsor's 410 locked at a 20 gwei cap fits this [chain]. Error `TX_SPONSOR_BELOW_WATER_LEVEL`: code 164 in community logs, 159 in the kit's table. The exact code is unclear; match on the text. |
| 11 | FaucetSponsor charges allowance for full gas limit; registry settles only gas used; willPay runs before execution | **Confirmed** | [spec] "Fee obligation": `gas_used × effective_gas_price`. [kit] "Upfront reservation vs. settlement". [community] measured examples. |
| 12 | EIP doesn't define "activation" | **Confirmed** | [spec] has no activation concept. The kit uses the word only for the account-exists rule (#9). |

### New facts not in CLAUDE.md (important)

1. **A refused sponsorship is NOT dropped on Atlantic: it is included and the SENDER pays.**
   The spec says a failed authorization is "invalid, no receipt". Atlantic v0.19.0 does
   something else: if `willPay` returns false or reverts, the tx is **included with
   status 0, the sender's nonce is used, and the sender is charged** for the gas used
   [kit SKILL "A sponsor that declines doesn't drop the transaction"; community tx `0xb3263ec5…`].
   Nobody has tested what happens when the sender has **0 balance** [community "What could
   not be established"]; the kit only says "A sender with no balance can't pay for a decline."
   → Our SDK **must preflight `willPay` with `eth_call` before sending** and refuse to
   broadcast a request that will be declined.
2. **Admission does not run the policy for real.** The pool runs `willPay` at admission only
   to learn which storage slots it touches, then throws the result away. The binding decision
   is made once, at execution [kit SKILL].
3. **`eth_call` uses base fee 0 unless you pass a legacy `gasPrice`** [community]. Preflight
   must pass `gasPrice = maxFeePerGas`. Our policy shouldn't read `block.basefee` anyway.
4. **Calls accept `payer`/`payerData`.** `eth_call`, `eth_estimateGas` and
   `eth_createAccessList` take extra `payer` and `payerData` fields, so a gas estimate
   includes `willPay` [kit SKILL]. If the sponsor caps `gasLimit`, pass `gas` explicitly.
5. **Encoding trap:** `r` and `s` must be minimal RLP integers (leading zeros stripped).
   Otherwise about 1 in 128 txs fails with `TX_DECODE_FAILED` [kit]. `y_parity` is 0/1, not 27/28.
6. **viem and ethers can't send 0x53.** Encode it ourselves and use
   `eth_sendRawTransaction` [kit]. We built a working encoder in ~15 lines with viem's `toRlp`
   (see §1 #7).
7. **Parallelism.** Every slot `willPay` writes joins the tx's write set. Two sponsored txs
   writing the same slot run one after the other. Per-sender slots are free; per-shop slots
   serialize that shop's customers [kit]. A declined call still counts its slots.
8. **Kit guidance: `willPay` should be deterministic.** No `block.timestamp`, `block.number`
   or external calls [kit]. See §5(b) for why a per-day window still seems safe.
9. **Vault exit is all-or-nothing.** `withdraw` must be the full balance, and sponsorship
   stops while an exit is pending. Admission also requires `maxFeePerGas ≤ vault cap`
   (`TX_SPONSOR_GASPRICE_TOO_HIGH`) [spec + kit].
10. **Fees are settled per block.** The vault is debited from the balance at block N−1, so a
    top-up takes effect from the next block [spec].

---

## 3. Circle test USDC on Atlantic (read on chain)

Contract [`0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B`](https://atlantic.pharosscan.xyz/address/0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B):
a Circle FiatToken proxy. Implementation `0x02c3fe2d1700814ec27da9e447f7957329c96126`
(23,464 bytes); admin `0x667b894bcc6899f5df1eba73c006b94c661a2d95`.

| Check | Result |
|---|---|
| `symbol()` / `name()` | `USDC` / `USDC` |
| `decimals()` | **6** ✔ |
| `version()` | `2` (FiatToken v2.x) |
| `totalSupply()` | ≈ 100,131,829 USDC |
| EIP-712 domain | name `USDC`, version `2`, chainId 688689, verifyingContract = proxy. We recomputed `DOMAIN_SEPARATOR` and it matches the on-chain value `0x29a275a0…572afd` ✔ |
| **EIP-2612 `permit`** | **Yes.** `PERMIT_TYPEHASH` and `nonces(address)` answer; implementation contains `permit(address,address,uint256,uint256,uint8,bytes32,bytes32)` (`0xd505accf`) |
| **EIP-3009 `transferWithAuthorization`** | **Yes.** Both the v,r,s (`0xe3ee160e`) and `bytes signature` (`0xcf092995`) forms, plus `receiveWithAuthorization` (`0xef55bec6`), `cancelAuthorization`, `authorizationState` |
| `eip712Domain()` (ERC-5267) | Not supported (reverts). Build the domain by hand from the values above. |

How we checked: `eth_call` on each getter, plus a selector search in the implementation
bytecode. We did not decompile the bytecode; this is Circle's published FiatToken, whose
source is public.

---

## 4. Answers to the Phase 0 questions

### (a) Can a never-seen account send a sponsored 0x53?

**No.** Reproduced by us: `errcode 80004, INVALID_ACCOUNT_ADDRESS`, rejected at the RPC.
No hash and no nonce are used, and it costs nothing.

- What "seen" means: the account must exist in state. `eth_getProof` returns a Pharos-only
  field `isExist` [community; we saw the field in our own `eth_getProof` call]. The
  account's nonce can still be 0.
- What creates the account: receiving native coin (0.001 was tested) [kit + community]. After
  that, the *same signed bytes* are accepted [community].
- **Receiving only USDC does NOT create the account.** We found a real USDC recipient on
  chain with 0 native balance, nonce 0 and `isExist = false`. A customer who only used the
  Circle USDC faucet would still be refused. Control check: accounts that hold native coin
  (`0x6479…8190` and `0x…dEaD`) both report `isExist = true`, so the field behaves as
  expected. Only one USDC-only sample was found before a wider log scan timed out on the
  public RPC's rate limit.
- Untested: whether a **0-value** native transfer, or a tiny one like 1 wei, creates the
  account. A 1-wei touch almost certainly does (any non-empty balance means the account
  exists). Testing it needs a funded key → Phase 1, first thing.

**Cleanest workaround (recommended):** the shop "onboards" the customer with one normal,
shop-paid transaction that does two things:

- marks the customer as invited by this shop;
- sends a dust amount of native coin, which creates the account.

The customer then sends the sponsored `activate` with 0 gas. Doing the touch through the
contract (`onboard(customer)`) instead of a plain transfer:

- puts it on chain as part of the shop's flow;
- lets `willPay` refuse `activate` from anyone the shop didn't invite, which stops strangers
  from burning a shop's budget on fake activations;
- lets the proof say honestly: "customer paid 0 gas; their only native coin is the 1-wei
  onboarding dust, unchanged afterwards".

If a 0-value touch turns out to work, the customer's balance is exactly 0.

### (b) Can `willPay` write state (reserve quota)?

**Yes.** This is the intended design [spec Rationale: "Allowing the authorization call to
write state lets a payer update quotas…"].

- If `willPay` returns canonical `true`, its writes are kept, **even if the body then
  reverts**.
- If it returns false, reverts or runs out of gas, all its writes are rolled back.
- `willPay`'s gas comes out of the transaction's own `gasLimit`.

Caveats:

- The admission-time run is discarded, and only the execution run counts.
- Slots that `willPay` writes serialize transactions; per-shop budget slots serialize that
  shop's customers. That's fine for a corner shop.
- `msg.sender == ctx.sender` must be enforced.
- `willPay` is public: anyone can call it directly in a normal tx (paying their own gas) to
  burn **their own** quota and reserve shop budget. The invite gate and per-customer daily
  cap limit this. It will be documented as a limitation.

### (c) Can our `pay()` credit unused gas back to the shop budget?

**Probably yes, approximately, but it isn't proven yet.**

How it would work:

1. `willPay` records a per-sender pending reservation (`gasLimit × maxFeePerGas`).
2. At the end of `pay()`/`activate()`, the body reads `gasleft()` and `tx.gasprice`.
3. It computes `charge = (gasLimit − gasleft() + EPILOGUE) × tx.gasprice`, which always
   leaves a small margin above the real cost.
4. It credits `reservation − charge` back to the shop's daily budget and clears the pending
   reservation.

This gives a charge that is never below the real cost and at most a few hundred gas above it.

To verify on Atlantic in Phase 1 (a tiny test contract):

- whether `tx.gasprice` inside a 0x53 body equals the effective gas price;
- whether `gasleft()` in the body is measured against the transaction's `gasLimit`, after
  intrinsic gas and `willPay` gas are taken out.

Built-in limits:

- If the body reverts, the credit-back reverts too, so the shop is charged the worst case.
  That is safe and honest: the payer really paid.
- A stale pending reservation (from a reverted body) must not be creditable later by a
  non-sponsored call. Mitigation: `willPay` overwrites the pending slot, and `pay()` only
  credits a reservation made in the same block.

**Fallback if the test fails:** worst-case reservation, with `gasLimit` capped at about
estimate × 1.2. With base fee fixed at 1 gwei and `maxFeePerGas` = 1 gwei, over-charging
is then only gasLimit vs gasUsed (≤ ~20%), and the README will say so.

---

## 5. Does our design break anything? (rules check)

`docs/CHALLENGE.md` has no official rules pasted yet, so this checks against the kit and
the X post only.

| Topic | Finding | Impact |
|---|---|---|
| Vault funding for our own sponsor (Track 1) | Our sponsor needs **≥ 20 native tokens locked at a 1 gwei cap**, more at higher caps. The kit: "a self-deployed sponsor needs a locked registry balance above the water level … To request funding, apply to the organizer with your public source repository. The organizer and reviewers check the code before funding. Until then, test your policy locally and meet the on-chain requirement against ChallengeSponsor." | **Blocker for the on-chain proof** unless the owner gets ~21+ tokens or applies for organizer funding. Plan: keep the vault cap at **1 gwei** (lowest workable cap → 20-token water level). Sponsored txs must sign `maxFeePerGas = 1 gwei`, priority 0. |
| Required submission evidence (kit) | "Complete at least **2 boundaries** plus Account **B's clean control**. At least one boundary needs on-chain evidence (a receipt, or budget readings at stated blocks before/after). The other can be a reproducible preflight decision." Registered participants receive a pre-activated **A/B/C account trio** (A and B have budgets on ChallengeSponsor, C has none). | The owner must **register** to get A/B/C keys. Our proof should also include the kit's B-control and boundaries against ChallengeSponsor, so we meet the baseline even before our own vault is funded. |
| Track names | Kit: `tracks/01-policy-contract` (Track 1), `02-preflight-guard` (SDK), `03-gasless-agent` / "Gasless apps (Track 3)" via TargetedSponsor allowlisting. | Track 1 is still right for us. CLAUDE.md's "Track 2 = integration tooling" roughly matches 02-preflight-guard. |
| Proof steps 4–7 "rejected" | On Atlantic a declined request is **included and the sender pays** (see §2 new fact 1). A 0-balance sender's decline is untested. | Show each rejection two ways: (1) a reproducible `eth_call` preflight returning false with the reason (the kit accepts this as boundary evidence); (2) a real included-and-declined receipt from a funded "attacker" account showing that the vault didn't move and the sender paid. We will **not** let a real customer send a doomed tx: the SDK refuses. |
| `block.timestamp` in `willPay` (per-day quotas) | Kit advises against it (determinism). All validators run a block with the same timestamp, so on-chain execution stays deterministic; only preview-vs-execution can differ. A day rollover only makes quotas **looser** (counters reset), so a preview "yes" can't become "no" because of it. | Keep daily windows (`block.timestamp / 1 days`). Document the reasoning in the README. |
| External calls in `willPay` | Kit advises none. Our `willPay` needs none: permit/transfer happen in the body. | OK |
| Responsible testing | "Do not test against official production payers, other participants' credentials, DoS/flood traffic, or chain admin permissions." | Our "non-PharoShop target" test must hit **our own** sponsor with another target, never someone else's sponsor. Our one throwaway 0x53 named FaucetSponsor; it was refused at the RPC and cost nothing. |
| No keys in git | Kit's `proof-pack` scans for keys | Already our rule. |

---

## 6. Plan changes that follow from this

1. **Add `onboard(customer)` (shop-paid, normal tx).** It invites the customer and sends dust
   to create their account. `activate` is only sponsored for invited customers.
2. **USDC has both permit and EIP-3009.** Keep `permit` in `activate` (approve once,
   `transferFrom` later, which fits "activate once"). EIP-3009 `receiveWithAuthorization` is
   a possible per-payment alternative that needs no standing allowance, but it adds a
   signature per payment. We stay with permit.
3. **ERC-165 with the exact three probe answers**, or the registry refuses our deposit.
4. **Vault cap 1 gwei; sign every sponsored tx at `maxFeePerGas = 1 gwei`, priority 0.**
5. **SDK preflight is mandatory:** `eth_call` `willPay` from the real sender with
   `gasPrice = maxFeePerGas`, check vault ≥ water level, check `isExist`. Refuse to broadcast
   when any check fails.
6. **Proof includes kit baseline evidence** (B control + 2 boundaries) alongside our own 8
   steps. Rejection steps use preflight + funded-attacker receipts.
7. **Fair accounting** stays "preferred, pending a Phase 1 on-chain test of `tx.gasprice` /
   `gasleft()` in a 0x53 body".
8. **Name the native coin carefully** in the UI until PHRS vs PROS is settled.

## 7. Open questions (to test in Phase 1 or ask the organizers)

- Does a 0-value (or 1-wei) native transfer create the account (`isExist`)?
- In a 0x53 body: is `tx.gasprice` the effective price, and how does `gasleft()` relate to `gasLimit`?
- What happens to a declined 0x53 from a sender with **0** balance: dropped, or included?
- Exact water-level error code (164 vs 159). Low priority: we match on the error text.
- Official rules text: deadline, tracks, judging, token symbol, funding process.

## Appendix: how we checked (reproducible)

All reads used the public RPC with viem 2.x scripts kept outside the repo. Calls used:

- `eth_chainId`, `eth_getBlockByNumber`, `eth_gasPrice`, `eth_getCode`
- `eth_call` on the registry getters and the USDC getters
- `eth_getStorageAt` on the EIP-1967 and FiatToken implementation slots
- `eth_getProof` (`isExist`)
- `eth_getLogs` on USDC `Transfer`
- `eth_sendRawTransaction` with one throwaway, unfunded 0x53 (refused with 80004)

These scripts become `sdk/` and `scripts/` code in Phase 1.

---

## 8. Check against the official rules (added 9 Dec 2026, after `docs/CHALLENGE.md` was filled in)

The official rules win over everything above. Where they differ:

| Topic | Before (research / old CLAUDE.md) | Official rules | Result |
|---|---|---|---|
| Gas token | Kit said PROS; community said PHRS | **PHRS** is the testnet gas token. Rewards are paid in PROS. | Resolved: use PHRS. The kit is wrong on this. |
| Version | Kit: Atlantic v0.19.0 | "Campaign technical baseline v18.0" | Mismatch, unexplained. All our facts were read from the live chain, so they hold for whatever runs now. |
| "Core challenge sponsor" | Kit: quota exercises on ChallengeSponsor `0xfa21…431B` | Rules name **`0x78e4…dA66`** (the kit's TargetedSponsor) as core sponsor. ChallengeSponsor isn't mentioned. | Use the rules' addresses. We don't send through either one anyway (our own sponsor). |
| Starter kit official? | Unconfirmed | Rules mention a "Quickstart" but link no repo | **Still unconfirmed.** Use it only as a reference. |
| Vault funding for a self-deployed sponsor | Kit: "apply to the organizer with your public source repository" | **Rules don't say.** Base-round participants share TargetedSponsor and a sponsor funding pool. Self-deployed sponsors are allowed "with equivalent test roles". | Ask on the official Discord. Fallback: the owner collects ≥ 21 PHRS. Without ≥ 20 PHRS locked, even declines naming our sponsor are refused before inclusion, so no boundary receipts are possible. |
| Required evidence | Kit: 2 boundaries, one may be a preflight decision | **On-chain receipts for at least two boundary cases**, boundary-verification script, Account B control tx, initial account + quota snapshots, fee-attribution write-up (balances, receipts, settlement). Vault deltas alone aren't enough. | §5 row "other can be a reproducible preflight decision" is **superseded**: all boundaries need receipts. We plan ≥ 3. |
| Judging | 40/25/20/15 weights (community) | Three criteria, no weights: practical engineering value, boundary verification, reproducibility | Weights removed from CLAUDE.md. |
| Tracks | "Track 2 = integration tooling" | T1 willPay policy; T2 preflight guard / diagnostics / pool monitor; T3 minimal gasless app or agent loop | We stay on **Track 1**. The app is the reusable demo. |
| Test accounts | Planned a separate funded "attacker" wallet and throwaway customers | A/B/C are assigned at registration, pre-activated, with a small diagnostic gas balance. **"Creating extra wallets" earns no credit.** Reviewers rerun with **fresh accounts**. | No extra wallets. Declined txs come from A (its own limits) and C (zero quota). Scripts read keys from `.env`. The unfunded throwaway key from §2 #9 was a one-off probe; it isn't part of the submission. |
| "Customer has 0 PHRS" | Proof step "customer PHRS stays 0" | A/B/C hold diagnostic PHRS. Fee attribution must use balances, receipts and settlement. | Prove "never pays gas" with sender balance delta = 0 per approved tx. |
| Activation / onboarding | Planned on-chain `onboard()` invite | Rules: "your address must be activated once on-chain", plus Track 1 suggests "off-chain authorization vouchers through payerData" | Invite replaced by a **shop-signed voucher in `payerData`**. It also covers the boundary "C claims A's identity through payerData". |
| Quota resets | Our design: daily per-customer limits | "Allocated quotas are fixed for the round, with no dynamic top-ups or resets" | This applies to the organizers' shared pool, not to our own sponsor. Daily limits in our contract are fine, but the README must say they belong to PharoShop. |
| Fee rules | — | Rules §2 confirm: approved → sponsor pays; app revert after approval → uses quota, payer pays; included rejection → **may charge the sender** | Matches §2 "new facts" 1. Our tests must show all three distinctions. |

**Gaps in the pasted rules:** the numbering jumps from §5 to §7 (no §6), and the heading
of boundary group B was not captured. Worth re-checking the Notion page for a missing
section (it could hold the funding process or the deadline).

---

## 9. Where to get Atlantic PHRS (checked 9 Dec 2026)

**No official Atlantic faucet link was found.**

- **Starter kit:** says "Claim once from the Atlantic faucet" but gives no URL.
- **Official rules:** list no faucet.
- **docs.pharos.xyz:**
  - The [Atlantic Testnet page](https://docs.pharos.xyz/getting-started/network/atlantic-testnet.md) lists RPC, WSS (`wss://atlantic.dplabs-internal.com`), explorer and rate limits, but no faucet.
  - `/network-overview/faucet` is a 404.
  - "[Get PROS Gas](https://docs.pharos.xyz/getting-started/get-pros-gas.md)" is for **mainnet** PROS (port.pharos.xyz), not testnet.
- **[Alchemy's Atlantic page](https://www.alchemy.com/rpc/pharos-atlantic):** confirms chain 688689 / PHRS and offers an RPC endpoint (`https://pharos-atlantic.g.alchemy.com/v2/<key>`, free account), but no faucet.
- **[OKX Wallet's Pharos faucet campaign](https://web3.okx.com/learn/exploring-pharos-testnet-faucet-web3-opportunities):** ran 13 Jun – 13 Jul 2025 and has ended.
- **Third-party "faucet bots"** on GitHub: unofficial. Don't use them; they ask for wallet keys.

The way to get PHRS is to ask on the official Discord (https://discord.com/invite/pharos, the support channel named in the rules). Any PHRS received activates the wallet (80004 rule).

**Side finding:** docs.pharos.xyz's [x402 Atlantic guide](https://docs.pharos.xyz/developer-guide/x402/x402-atlantic-testnet.md) uses a different test USDC, `0xE0BE08c77f415F577A1B3A9aD7a1Df1479564ec8`. We keep Circle's `0xcfC8…Fc8B` (verified in §3). Check the other one on chain before Phase 1 in case it's the one Pharos expects.

## 10. Contract build facts (added 10 Dec 2026, Phase 3)

**EVM version: Atlantic runs Cancun opcodes.** We ran tiny bytecode through `eth_call` with a
state override (code placed at an unused address) on the public RPC:

| Probe | Result |
|---|---|
| Control: return 1 | `0x…01` ✔ |
| Control: `INVALID` (0xfe) | error "encounter instruction INVALID or SELFDESTRUCT(not supported now) or CALLCODE(invalid in AntChainBase)" ✔ (the probe method can fail) |
| `PUSH0` (Shanghai) | works |
| `MCOPY` (Cancun) | works, copied value read back correctly |
| `TSTORE`/`TLOAD` (Cancun) | works, stored 1 read back as 1 |

So `contracts/foundry.toml` uses `evm_version = "cancun"` with solc 0.8.30. Note the error text:
**`SELFDESTRUCT` and `CALLCODE` are not supported** on Atlantic; our contract and OpenZeppelin
v5.7 use neither. A contract-creation `eth_call` (no `to`) returned `0x` for every probe, so that
style of probe tells you nothing here; use a state override.

**Gas measured in Foundry tests** (Ethereum gas schedule; recheck with `eth_estimateGas` on
Atlantic in Phase 4, which can differ):

| Part of a sponsored tx | Gas (max seen) |
|---|---|
| `willPay`, approval (first write of both quota slots) | ~96,000 |
| `willPay`, refusal | ~26,000 |
| `activate` body (with `permit`) | ~87,000 |
| `pay` body (USDC `transferFrom`) | ~59,000 |

`willPay` gas comes out of the transaction's own `gasLimit`, so a sponsored `activate` needs about
21,000 + calldata + 96,000 + 87,000 ≈ 210,000 gas and a `pay` about 180,000. The constructor cap
for tests is 300,000; set the real `gasLimitCap` from Atlantic estimates × 1.2.

**Gas refund ("fair accounting"): not built (fallback taken).** It needs the on-chain probe of
`tx.gasprice` / `gasleft()` inside a 0x53 body (§4c), which needs a funded owner wallet. The
contract reserves the worst case (`gasLimit × maxFeePerGas`) against the shop budget. With a tight
gas cap and fee fixed at 1 gwei, the over-reservation is the gap between `gasLimit` and `gasUsed`.
