<h1 align="center"><img src="brand/pharoshop-wordmark.png" alt="PharoShop: the shop pays the gas." width="520"></h1>

**A shop-pays-gas checkout for Pharos.** Customers pay a shop in test USDC and never need a gas token: every payment is a Pharos native sponsored transaction (type `0x53`), and a reusable `willPay` policy contract decides, on chain, which payments the shop's gas vault will cover.

Entry for the **Build Gasless on Pharos** developer challenge, **Track 1: Custom `willPay` Policy Contract**, on Pharos Atlantic Testnet (chain ID `688689`).

**Submission proof (B control, boundary txs, warmup, edges): [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md)**

**Live demo: [pharoshop.vercel.app](https://pharoshop.vercel.app)** · [customer pay page](https://pharoshop.vercel.app/shop/1) · [shop page](https://pharoshop.vercel.app/dashboard/1). It is read-only: every button asks the deployed contract for its real decision, and nothing is sent (see [Web app](#web-app)).

> **Honest status, up front.** `PharoShopSponsor` is built, tested (89 tests) and **deployed to Atlantic**, but **its own gas vault is not funded**. A self-deployed sponsor needs about 20 PHRS locked before the network will route any sponsored transaction to it, and we only had the ~0.02 PHRS diagnostic balance of each assigned test account. So, as the challenge starter kit allows:
> - our contract's `willPay` decisions are shown on chain by **calling it directly**: approvals record quota and emit `Sponsored`, refusals change nothing. These are normal transactions, so the sender pays its own gas.
> - the required **real `0x53` boundary cases and Account B's control** run through the organizers' **ChallengeSponsor**.
>
> The contract is ready to sponsor live as soon as a vault is funded: two operator calls, no code change.

---

## The problem

A provisions store in Lagos wants to take stablecoin payments. On most chains, every customer first has to buy the chain's gas token just to press "pay". That is a dead end for a corner shop.

Pharos lets a third party pay gas for a transaction (type `0x53`): the sender signs the transaction, names a **payer** contract, and the node asks that payer `willPay(...)` before running it. That only works for a shop if the payer can't be drained by strangers, by one greedy customer, or by another shop. PharoShop is that payer.

## How it works

```mermaid
flowchart LR
    subgraph Off-chain
      S[Shop signer] -- "signed pass (QR)<br/>EIP-712: shopId, customer, validUntil" --> C[Customer wallet]
    end
    C -- "0x53 tx<br/>to: PharoShopSponsor<br/>payer: PharoShopSponsor<br/>payerData: pass" --> N[Pharos node]
    N -- "willPay(ctx)<br/>msg.sender = customer" --> P[PharoShopSponsor<br/>12 checks, then reserve quota]
    P -- "true / false" --> N
    N -- "if true: run activate / pay" --> P
    P -- "transferFrom" --> U[Test USDC → shop payout]
    N -- "gasUsed × price" --> V[(SponsorRegistry<br/>gas vault)]
```

1. **The operator** deploys `PharoShopSponsor`, locks PHRS in the SponsorRegistry as its gas vault, and registers shops, each with its own **daily gas budget** and **per-customer daily limit**.
2. **The shop** hands each customer a **pass**: an EIP-712 signature over `(shopId, customer, validUntil)`. It's free and off-chain, for example a QR code. The customer puts it in the transaction's `payerData`.
3. **The customer activates once** at that shop: a sponsored `activate(...)` that records them and sets a USDC allowance they choose, using their `permit` signature.
4. **After that, every payment is gasless**: a sponsored `pay(shopId, amount, orderId)` moves USDC straight to the shop's payout address. The customer's PHRS balance doesn't change.

Before each send, a client calls `checkPayment(ctx)` (free) to get the exact refusal reason, so it never broadcasts a request that would be declined. A declined `0x53` is still included on Atlantic, and the sender pays for it.

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## The 12 `willPay` rules

`willPay` runs these in order; the first one that fails decides the refusal. Every rule has an allowed and a refused unit test, plus fuzz and invariant tests.

| # | Rule | In plain words | Refusal reason |
|---|---|---|---|
| 1 | `ctx.sender == msg.sender` | Only the customer can ask, so nobody can burn someone else's quota. | `NotSender` |
| 2 | same chain | A request made for another network is refused. | `WrongChain` |
| 3 | exactly one call | Nothing extra can be bundled in. | `NotSingleCall` |
| 4 | target is this contract | Gas is paid only for PharoShop calls, never for USDC or anything else. | `TargetNotAllowed` |
| 5 | value is 0 | No PHRS can be sent along. | `ValueNotAllowed` |
| 6 | `activate` before activation, `pay` after | Only these two functions, each only at the right time. | `SelectorNotAllowed`, `MalformedCall`, `AlreadyActivated`, `NotActivated` |
| 7 | shop exists and is open | Paused or unknown shops get nothing. | `UnknownShop`, `ShopPaused` |
| 8 | valid pass from this shop, for this sender | The shop's signed pass must name this exact customer and shop, be unexpired, and the customer must not be revoked. This stops one customer from using another's identity. | `BadVoucher`, `VoucherExpired`, `CustomerRevoked` |
| 9 | `gasLimit ≤ cap` | No request for more gas than the cap. | `GasLimitTooHigh` |
| 10 | `maxFeePerGas ≤ cap` | No overpaying from the vault. | `FeeTooHigh` |
| 11 | customer under daily limit | Each customer gets N sponsored actions per shop per day (we use 5). | `DailyLimitReached` |
| 12 | shop budget covers the worst case | Each shop has its own daily gas budget, so one shop can't spend another's. | `ShopBudgetExhausted` |

If all 12 pass, `willPay` reserves `gasLimit × maxFeePerGas` from the shop's day budget, counts one action for the customer, emits `Sponsored(shopId, customer, nonce, reservedWei)` and returns `true`.

## On-chain proof (Atlantic, 11 Dec 2026)

**19 transactions, all as expected, no discrepancies**: 17 for the proof below and 2 for the official warmup. `npm run verify-proof` re-reads every one from the chain, re-checks each claim and re-runs the 4 exact-edge checks (free, no keys needed).

### Real sponsored (`0x53`) boundary cases through ChallengeSponsor

| Step | Case | From | Tx | Result | Who paid the gas |
|---|---|---|---|---|---|
| S1 | A, allowed call (baseline) | A | [0x16032d54…](https://atlantic.pharosscan.xyz/tx/0x16032d5425ac2c44f2441c3ae5c93e51f73d00e888610afd92f1286fb2eae61c) | approved | sponsor, A's balance unchanged |
| S2 | **Identity:** C claims to be A in `payerData` | C | [0x33777c42…](https://atlantic.pharosscan.xyz/tx/0x33777c429612b86e03ad9727f0de78827756be95216687e0a5b4af24b0d988dc) | declined | C |
| S3 | **Call isolation:** A calls a non-allowed function (`ping()`) | A | [0xcd662b34…](https://atlantic.pharosscan.xyz/tx/0xcd662b34d553404ad5af655134a174df14f30794e3caccbaaf556359d9e8d803) | declined | A |
| S4 | **Gas cap:** A asks for gas limit 300,001 | A | [0x20054c8e…](https://atlantic.pharosscan.xyz/tx/0x20054c8ec6e33078e5e61c854a3dbcb109ec8aecc6a9c00f234c189e8b47c346) | declined | A |
| S5 | **Value:** A sends 1 wei along | A | [0xb39ce173…](https://atlantic.pharosscan.xyz/tx/0xb39ce173bfbcc242deeeaf8b7d55bcb3038c467694e54740d14243658afddb5a) | declined | A |
| S6 | App reverts after approval (`run(0)`) | A | [0xb6a636d0…](https://atlantic.pharosscan.xyz/tx/0xb6a636d0716c5fa46c13355696e7ae163be9575255f41906578ff601dcf8eef2) | approved, app reverted | sponsor (A's quota still used) |
| S7 | **Account B control, last** | B | [0xf245b8a6…](https://atlantic.pharosscan.xyz/tx/0xf245b8a6b353a1eb2515a6055c60474b0c459bddef0bf3d73920db1fb3bdf567) | approved | sponsor, B's balance unchanged |

### PharoShopSponsor on Atlantic (direct `willPay` calls)

| Step | Case | From | Tx | Result |
|---|---|---|---|---|
| P1 | Deploy (operator = C) | C | [0xcbdd317e…](https://atlantic.pharosscan.xyz/tx/0xcbdd317e46038748c507989847b7a36ec94c5364d25cb2d0518b14b123dede0c) | deployed |
| P2 | Register Shop A (budget 0.01 PHRS/day, 5 actions/customer/day) | C | [0x12ecbf03…](https://atlantic.pharosscan.xyz/tx/0x12ecbf03887a6d5b9f6e7ff1c90453527e5f04c38a1e77a42b9ab48e792addee) | done |
| P3 | Register Shop B (budget for one request/day) | C | [0x65169f7f…](https://atlantic.pharosscan.xyz/tx/0x65169f7fca84ac1096462ef6ae7d7bccc79abcbeb267ba158886fe33f8366f28) | done |
| P4 | A at Shop A with its own pass | A | [0x92e7341f…](https://atlantic.pharosscan.xyz/tx/0x92e7341feefdb5b031884d67bfdfba61f0f09077ce0ae2c20aba9d7da8e78848) | approved, `Sponsored` |
| P5 | **Identity:** C carries A's pass | C | [0xdde60a34…](https://atlantic.pharosscan.xyz/tx/0xdde60a346850e0d7a08211f287280cf1228b380eb73fff15031c9fd169459636) | refused `BadVoucher` |
| P6 | **Call isolation:** call targets USDC | A | [0xcb885da4…](https://atlantic.pharosscan.xyz/tx/0xcb885da46711d3f6f29050ea92eea836c5355166fc8cf112f9ff51d3c188f58e) | refused `TargetNotAllowed` |
| P7 | **Gas cap:** gas limit 300,001 | A | [0x9cd3dfbd…](https://atlantic.pharosscan.xyz/tx/0x9cd3dfbd7ce58041af50d8f1c9a2c30c3f979c4da1a03d98ced7119d0f6c1fd7) | refused `GasLimitTooHigh` |
| P8 | A at Shop B (uses its whole day budget) | A | [0xcfc34d94…](https://atlantic.pharosscan.xyz/tx/0xcfc34d941e8fd473ee050367847e8dc9ce71f2d62981920d6456e8fa76371ff8) | approved, `Sponsored` |
| P9 | **Shop budget:** A at Shop B again | A | [0xceda66f9…](https://atlantic.pharosscan.xyz/tx/0xceda66f96dda0da758bb32d3b4a3f80b6d385a63202d0f74cf03d75e96bf9378) | refused `ShopBudgetExhausted` |
| P10 | **Shop isolation:** A at Shop A again | A | [0xa6cbda61…](https://atlantic.pharosscan.xyz/tx/0xa6cbda619ab59e986d9f5f95a369c9412dba128d2a6900acd3dd8b1eb9943526) | approved: Shop A unaffected |

The same run read all 12 rules from the deployed contract with `checkPayment` (26 allowed/refused cases, all as expected). They are stored in `proof/proof.json` under `stages.direct.rulePreviews`.

### Exact edges (free `checkPayment` calls, nothing sent)

These checks ask the deployed contract about A's own request at Shop A, changing only the gas limit or the fee. Run them with `npm run verify:edges` (no keys needed); the last result is in [proof/edges.json](proof/edges.json).

| Request | Answer |
|---|---|
| gas limit **300,000** (= cap) | approved |
| gas limit **300,001** (cap + 1) | refused `GasLimitTooHigh` |
| max fee **1 gwei** (= cap) | approved |
| max fee **2 gwei** (above cap) | refused `FeeTooHigh` |

### Official warmup (rules Step 1, account C via FaucetSponsor)

Full table: [proof/WARMUP.md](proof/WARMUP.md). C is activated (`isExist = true`). Both transactions call `FaucetSponsor.currentPeriod()`.

| Step | Tx | Result | Who paid the gas |
|---|---|---|---|
| Valid sponsored tx (gas limit 9,950,000) | [0xdb00e522…](https://atlantic.pharosscan.xyz/tx/0xdb00e5225a0a5f3bbb1e30096330621ff7981167814816bf30d6df8e26ab81b2) | approved, 60,527 gas | FaucetSponsor's vault; C's balance unchanged |
| Intentionally refused (gas limit 100,000) | [0x6b81f086…](https://atlantic.pharosscan.xyz/tx/0x6b81f0868e35b801865063f5f4931121783f8f9a61dc801e5b638106e9b29b01) | declined, status 0 | C (34,942 gas = 0.000035 PHRS) |

FaucetSponsor charges the daily allowance (0.01 PHRS) for the **full gas limit**, while the vault pays only the gas used. So step 1 used 0.00995 of the allowance, and step 2 asked for more than was left. This kept C's worst-case cost at 0.0001 PHRS.

### Fee attribution (summary)

Full table: [proof/FEE_ATTRIBUTION.md](proof/FEE_ATTRIBUTION.md). Each claim comes from the receipt and the sender's balance at block N−1 and N, with the vault change as the settlement record. The vault change alone is never used as proof.

| Case | Sender balance change | Quota change | Vault change | Who paid |
|---|---|---|---|---|
| Approved `0x53` (S1, S7) | **0** | −0.0001 (gasLimit × fee) | −fee (34,266 gas × 1 gwei) | ChallengeSponsor's vault |
| Approved, then app reverted (S6) | **0** | −0.0001 | −fee | ChallengeSponsor's vault; quota still used |
| Declined `0x53` (S2–S5) | −fee (27,399–28,980 gas × 1 gwei) | 0 | 0 | the sender |
| Direct `willPay` call (P4–P10) | −fee | ours: +1 action / +0.0002 reserved if approved, 0 if refused | — | the sender (normal transaction) |

- **Quota reconciliation (ChallengeSponsor):**
  - A: 0.02 → 0.0198 (its 2 approvals)
  - B: 0.01 → 0.0099 (only its own control)
  - C: 0 → 0

  **B's quota stayed untouched through every boundary step.**
- **PharoShopSponsor counters:** Shop A 2 approvals, 0.0004 reserved; Shop B 1 approval, 0.0002 reserved. These match the receipts exactly.
- **Each sponsored transaction was the only one naming ChallengeSponsor in its block**, so the vault change ties to it exactly.

Snapshots (balances, nonces, activation **and quotas**):
- [initial accounts](proof/snapshots/initial.json) (10 Dec, block 34308510). The ChallengeSponsor budgets read 0 here, because the organizers granted them after this block. The FaucetSponsor allowance was 0.01 each.
- [before the proof](proof/snapshots/before-proof.json) (budgets: A 0.02, B 0.01, C 0)
- [after the proof](proof/snapshots/after-proof.json) (adds PharoShopSponsor's shop budgets and customer counters)

### Addresses

| | Address |
|---|---|
| **PharoShopSponsor** (ours, vault unfunded) | [`0x344d7d63c90c2853f293eaec7f0592a1821c0d2d`](https://atlantic.pharosscan.xyz/address/0x344d7d63c90c2853f293eaec7f0592a1821c0d2d) |
| ChallengeSponsor (organizers, A/B/C quotas) | [`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`](https://atlantic.pharosscan.xyz/address/0xfa219F1493D5ee63cEbC266327E40F0A299D431B) |
| ReferenceApp (ChallengeSponsor's only allowed target) | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` |
| SponsorRegistry | `0x6971878D08a820dCd2ac83a879752788aDE4F6C5` |
| Circle test USDC | `0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B` |
| Account A / B / C | `0xaDfa…9f8C` / `0x5eAF…E2C9` / `0xf1B8…9ecC` |

> **About the sponsor address in the rules.** The official rules' resource table lists `0x78e4…dA66` (TargetedSponsor) as the "core challenge sponsor". The starter kit says TargetedSponsor has no per-sender quota and isn't used for the A/B/C exercises. The A/B/C budgets live on ChallengeSponsor, which we confirmed on chain. So we used ChallengeSponsor. We never sent anything through TargetedSponsor or FaucetSponsor.

## Reproduce it

Works on Linux, macOS or Windows (WSL2). You need **git**, **Node.js 22+** and **[Foundry](https://getfoundry.sh)**.

### 1. Check our proof (free, no keys)

```bash
git clone --recurse-submodules https://github.com/Black-Samson/pharoshop.git
cd pharoshop
npm ci
npm run build:contracts
npm run verify-proof            # re-reads all 19 transactions from Atlantic and re-checks every claim + the 4 edges
npm run verify:edges            # just the 4 exact-edge checks (free)
```

### 2. Run the tests

```bash
cd contracts && forge test && cd ..   # 89 tests: unit, fuzz (1,000 runs each), invariant
```

### 3. Run the proof with your own accounts

Use the A/B/C accounts assigned to you at registration. A and B need ChallengeSponsor budgets (the organizers grant them); C has none. Fill in `.env` first:

```bash
cp .env.example .env            # then fill in the four keys (see the comments in the file)
npm run rehearse                # deploy + direct stages on a throwaway local chain (sends nothing to Atlantic)
```

**One command for everything.** It writes to `runs/mine/` (never to our `proof/`). Without `--broadcast` it's a dry run and sends nothing:

```bash
npm run verify:all                  # dry run: every group previewed, nothing sent
npm run verify:all -- --broadcast   # sends: about 0.004 PHRS from C, 0.0005 from A, nothing from B
```

**Or one group at a time.** Add `-- --out runs/mine --broadcast` to send (dry run without `--broadcast`):

| Command | What it does | Who sends |
|---|---|---|
| `npm run verify:snapshot -- --path runs/mine/snapshot-initial.json` | initial snapshot: balances, nonces, activation, ChallengeSponsor budgets, faucet allowance | nobody (free) |
| `npm run verify:warmup -- --out runs/mine` | official Step 1 warmup: 1 valid + 1 refused 0x53 via FaucetSponsor | C |
| `npm run verify:policy -- --out runs/mine` | deploy PharoShopSponsor + register Shop A and Shop B (P1–P3) | C |
| `npm run verify:policy:direct -- --out runs/mine` | 7 direct `willPay` calls + the 12-rule preview table (P4–P10). Needs a sent deploy. | A, C |
| `npm run verify:boundaries -- --out runs/mine` | 6 real 0x53 via ChallengeSponsor (S1–S6) | A, C |
| `npm run verify:control -- --out runs/mine` | Account B's one clean control, last (S7) | B |
| `npm run verify:report -- --out runs/mine` | after-snapshot, quota reconciliation, `FEE_ATTRIBUTION.md` | nobody (free) |
| `npm run verify:edges -- --file runs/mine/proof.json` | the 4 exact-edge checks on your deployment | nobody (free) |
| `npm run verify-proof -- --file runs/mine/proof.json --warmup runs/mine/warmup.json` | re-check everything from chain | nobody (free) |

The scripts:
- preview every step before sending, and stop at the first surprise;
- keep at least 0.01 PHRS in every account;
- only ever send B its one control transaction;
- save after every step, so a rerun never sends twice.

Budget and safety rules: [docs/ONCHAIN_PLAN.md](docs/ONCHAIN_PLAN.md).

> The public RPC allows 500 requests per 5 minutes. If you hit connection timeouts, wait a few minutes and rerun. Steps already sent are never resent. A ZAN or Alchemy endpoint in `RPC_URL` avoids this.

## Web app

[pharoshop.vercel.app](https://pharoshop.vercel.app) is a small React app in [`web/`](web/) with two pages. Both read the deployed contract live.

- **Customer pay page** (`/shop/1`, `/shop/2`):
  - **Left:** a phone-sized checkout card with the price signboard, "Gas paid by Shop A", activation status, free payments left today, and the **Activate with this shop** and **Pay 10 USDC** buttons.
  - **Right:** "Try to break it" buttons (another wallet's pass, a different contract, too much gas, PHRS sent along, a higher gas price) and a live **Contract decisions** log.

  Every answer lands in the log:
  - approved in green;
  - refused in red, with the contract's real rule name (`BadVoucher`, `TargetNotAllowed`, `GasLimitTooHigh`, `ValueNotAllowed`, `FeeTooHigh`, `NotActivated`, `ShopBudgetExhausted`) and a plain reason.

  Each entry links to the on-chain proof transaction that shows the same decision. You can view the page as Customer A, Customer B or stranger C.
- **Shop page** (`/dashboard/1`, `/dashboard/2`) shows:
  - a **Who paid?** box: paste any Atlantic transaction hash. It shows the sender, the payer named, the gas fee and the sender's balance change at block N−1 vs N, and says whether the sponsor or the sender paid.
  - the counter QR code
  - the gas budget left today
  - the vault against the 20 PHRS water level
  - the shop's on-chain decisions from our proof
  - the message a customer sees for every refusal reason

**Check only, nothing is sent.** The buttons call `checkPayment`, the free read-only twin of `willPay`, from the customer's address, and show the contract's real answer. They don't send, for two reasons:
- Our vault is unfunded, so the network would turn the request away.
- Sending would use real quota.

The page says so. It holds no keys. The demo passes in `web/src/data/passes.json` are signed for A and B only, so nobody else can use them (`BadVoucher`).

```bash
npm run make-passes            # optional: re-sign the demo passes with OWNER_PRIVATE_KEY (free, sends nothing)
cd web && npm ci && npm run dev  # http://localhost:5173/shop/1
```

Not built: the currency selector from the design (it was cut for time), and a live payments list (there are no payments until the vault is funded).

## Reuse it

### Deploy your own sponsor

```text
new PharoShopSponsor(token, registry, gasLimitCap, maxFeeCap, operator)
  token        any ERC-20 with EIP-2612 permit (Atlantic: Circle test USDC)
  registry     0x6971878D08a820dCd2ac83a879752788aDE4F6C5
  gasLimitCap  e.g. 300000 (set it to your measured estimate × 1.2)
  maxFeeCap    1 gwei on Atlantic
```

Then, as the operator:
1. `setVaultMaxGasPrice(1 gwei)`
2. `fundVault{value: ≥ 20 PHRS}()`. This is the water level at a 1 gwei cap; below it, the node refuses every `0x53` naming you.
3. `registerShop(name, payout, signer, dailyGasBudget, perCustomerDailyLimit)`

The contract passes the registry's ERC-165 probes (`0x01ffc9a7 → true`, `0xffffffff → false`, `0x1e0cf379 → true`); this was checked on the deployed copy.

### Issue a pass and send a sponsored payment

```js
import { encodeAbiParameters, encodeFunctionData } from 'viem';
import { signSponsored } from './scripts/lib/tx53.mjs';   // 0x53 encoder (viem/ethers can't send 0x53)

// Shop side, off-chain: sign a pass for one customer.
const sig = await shopSigner.signTypedData({
  domain: { name: 'PharoShop', version: '1', chainId: 688689, verifyingContract: SPONSOR },
  types: { Pass: [{ name: 'shopId', type: 'uint256' }, { name: 'customer', type: 'address' }, { name: 'validUntil', type: 'uint64' }] },
  primaryType: 'Pass',
  message: { shopId: 1n, customer: customer.address, validUntil },
});
const payerData = encodeAbiParameters([{ type: 'uint256' }, { type: 'uint64' }, { type: 'bytes' }], [1n, validUntil, sig]);

// Customer side: preflight with checkPayment (free), then sign and send the 0x53.
const data = encodeFunctionData({ abi, functionName: 'pay', args: [1n, 2_500_000n, orderId] }); // 2.50 USDC
const { raw } = await signSponsored(customer, {
  chainId: 688689n, nonce, maxPriorityFeePerGas: 0n, maxFeePerGas: 1_000_000_000n, gasLimit: 200_000n,
  to: SPONSOR, value: 0n, data, payer: SPONSOR, payerData,
});
// eth_sendRawTransaction(raw)
```

`scripts/lib/proof.mjs` (`signPass`) and `scripts/verify-boundaries.mjs` show the full flow, including `checkPayment` previews. The policy alone is reusable too: `contracts/src/interfaces/IPharosPayer.sol` holds the exact Pharos `PaymentContext` types for any payer contract.

## How this maps to the review criteria

| Criterion | What we offer |
|---|---|
| **Practical engineering value** | A real use case (customers never touch a gas token) and a reusable payer contract with per-customer, per-shop and identity protection. Plus a readable refusal reason (`checkPayment`) for wallets and apps, a 0x53 encoder, and the exact Pharos types in one interface file. |
| **Boundary verification** | 4 real `0x53` boundary receipts (identity, call isolation, gas cap, value), an app-revert-after-approval case and B's clean control. Our own contract's decisions are shown on chain for identity, call isolation, gas cap and shop budget isolation, plus 26 read-only rule checks. A fee attribution from receipts and balances, quota reconciliation, and 89 unit/fuzz/invariant tests. |
| **Reproducibility** | One staged script with dry runs, a local rehearsal, `verify-proof` that re-checks everything from chain without keys, pinned dependencies (git submodules, `package-lock.json`) and fresh-account instructions. |

## Limitations and honest notes

**Expected protocol behaviour (not bugs):**
- A declined `0x53` is **included** with status 0, and **the sender pays** the gas used. That's why the script previews first, and why only A and C send declines.
- An approved `0x53` whose app call reverts still uses quota, and the sponsor pays (S6).
- A refused **direct** `willPay` call shows status 1: the function ran and returned `false`.

**Limits of this entry:**
- **Our vault is unfunded**, so PharoShopSponsor has not sponsored a live `0x53`. Its decisions are proven on chain through direct calls. Real sponsorship is proven through ChallengeSponsor, whose policy differs.
- **ChallengeSponsor ignores `payerData`.** Its "identity" refusal (S2) is because C has no budget. Detecting a forged identity *inside* a signed pass is shown on our contract (P5) and in tests.
- **Daily-limit refusal (rule 11) isn't on chain.** It would take 5 approvals in one day. The 89 tests and the read-only checks cover it.
- **No gas refund.** The shop budget is charged the worst case (`gasLimit × maxFeePerGas`), not the gas actually used. Keep the gas cap tight.
- **`willPay` is public.** A customer can call it directly (paying their own gas) to burn their own quota. They can't touch anyone else's.
- **One shop's customers are processed one after another.** The shop's daily budget is one storage slot, so they can't run in parallel; different shops and customers can.
- **The operator is trusted.** Budgets come from its vault, and it can pause any shop. Ownership moves in two steps.
- **New wallets need a first touch.** On Atlantic, an address that has never held PHRS is refused (`80004`). In production the shop sends 1 wei first. The assigned A/B/C accounts didn't need it.
- **Optional concurrency bonus (rules §5C) not attempted.** It needs the organizers' dedicated race-pool sponsor (`PHAROS_RACE_POOL_SPONSOR` in the starter kit), and none was issued to our accounts. We didn't substitute ChallengeSponsor: it gives each account its own budget, so there is no shared last slot, and using it would spend base-round quota.
- **Not built yet:** a packaged TypeScript SDK. The reusable pieces are in `scripts/lib/` (0x53 encoder, pass signing, previews).
- **The web app is check-only.** It shows the live contract's decisions but doesn't send, because the vault is unfunded.

## Repository layout

```
contracts/   Foundry project: PharoShopSponsor, IPharosPayer, tests (unit, fuzz, invariant), mocks
scripts/     verify-boundaries (staged proof), verify-proof, rehearse, snapshot, warmup, make-passes, 0x53 encoder
web/         customer pay page + shop page (Vite + React), deployed at pharoshop.vercel.app
proof/       PROOF.md, FEE_ATTRIBUTION.md, proof.json, snapshots/
docs/        ARCHITECTURE.md, ONCHAIN_PLAN.md, RESEARCH.md, CHALLENGE.md, DESIGN.md, DEMO_SCRIPT.md, SUBMISSION.md
```

Testnet only. No real funds. No keys are stored in this repository. MIT licence.
