# PharoShop: submission proof

Track 1, Custom `willPay` Policy Contract · Pharos Atlantic Testnet (chain ID `688689`) · explorer: https://atlantic.pharosscan.xyz
Repository: https://github.com/Black-Samson/pharoshop · Live demo (read-only): https://pharoshop.vercel.app

Everything below can be re-checked from the chain with one command, no keys needed: `npm run verify-proof` ([how](#verify-it-yourself)).

## 1. Account B control

| | |
|---|---|
| **Account B** | [`0x5eAF7E6E509d8D0A343EF4539aCAECB09ceBE2C9`](https://atlantic.pharosscan.xyz/address/0x5eAF7E6E509d8D0A343EF4539aCAECB09ceBE2C9) |
| **Control tx (S7)** | [`0xf245b8a6b353a1eb2515a6055c60474b0c459bddef0bf3d73920db1fb3bdf567`](https://atlantic.pharosscan.xyz/tx/0xf245b8a6b353a1eb2515a6055c60474b0c459bddef0bf3d73920db1fb3bdf567) |
| Result | Approved 0x53 through ChallengeSponsor, status success. **B's balance didn't change** (sponsor paid 34,266 gas × 1 gwei). |
| Quota | B's ChallengeSponsor budget: 0.01 → 0.0099 PHRS, changed **only** by this transaction, which was sent last, after every boundary case. |

## 2. Boundary cases: real 0x53 through ChallengeSponsor

ChallengeSponsor `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` holds the A/B/C budgets (starter kit). Accounts:
- A `0xaDfa0CFC692C638dF3EA730fEF2B2D0C07359f8C`
- C `0xf1B859a703177ca6EAbA8C46d68a5FB52CdF9ecC`

| Step | Case | From | Tx | Result | Who paid |
|---|---|---|---|---|---|
| S2 | **Identity:** C sends as an unauthorized stranger, with payerData claiming A | C | [`0x33777c42…88dc`](https://atlantic.pharosscan.xyz/tx/0x33777c429612b86e03ad9727f0de78827756be95216687e0a5b4af24b0d988dc) | declined (status 0) | C |
| S3 | **Call isolation:** wrong function selector (`ping()`) | A | [`0xcd662b34…d803`](https://atlantic.pharosscan.xyz/tx/0xcd662b34d553404ad5af655134a174df14f30794e3caccbaaf556359d9e8d803) | declined (status 0) | A |
| S4 | **Gas cap:** gas limit 300,001 | A | [`0x20054c8e…c346`](https://atlantic.pharosscan.xyz/tx/0x20054c8ec6e33078e5e61c854a3dbcb109ec8aecc6a9c00f234c189e8b47c346) | declined (status 0) | A |
| S5 | **Value:** 1 wei attached | A | [`0xb39ce173…db5a`](https://atlantic.pharosscan.xyz/tx/0xb39ce173bfbcc242deeeaf8b7d55bcb3038c467694e54740d14243658afddb5a) | declined (status 0) | A |
| S1 | A's allowed call (baseline) | A | [`0x16032d54…e61c`](https://atlantic.pharosscan.xyz/tx/0x16032d5425ac2c44f2441c3ae5c93e51f73d00e888610afd92f1286fb2eae61c) | approved | sponsor (A unchanged) |
| S6 | App reverts after approval (`run(0)`) | A | [`0xb6a636d0…f2`](https://atlantic.pharosscan.xyz/tx/0xb6a636d0716c5fa46c13355696e7ae163be9575255f41906578ff601dcf8eef2) | approved, app reverted | sponsor; A's quota still used |

Quota reconciliation:
- A: 0.02 → 0.0198 (S1 + S6)
- B: 0.01 → 0.0099 (S7 only)
- C: 0 → 0

Each sponsored transaction was the only one naming ChallengeSponsor in its block, so the vault change matches its fee exactly. A declined 0x53 is included and charged to the sender (rules §2): this is expected behaviour, not a discrepancy.

## 3. Our policy contract on chain: PharoShopSponsor

**Contract:** [`0x344d7d63c90c2853f293eaec7f0592a1821c0d2d`](https://atlantic.pharosscan.xyz/address/0x344d7d63c90c2853f293eaec7f0592a1821c0d2d) (deploy tx [`0xcbdd317e…`](https://atlantic.pharosscan.xyz/tx/0xcbdd317e46038748c507989847b7a36ec94c5364d25cb2d0518b14b123dede0c)).

Its gas vault is not funded: the network needs about 20 PHRS locked, and we only had ~0.02 PHRS per test account. So its `willPay` decisions are recorded by calling it directly. These are normal transactions, so the sender pays its own gas. Approvals record quota and emit `Sponsored`; refusals change nothing.

| Step | Case | From | Tx | Decision |
|---|---|---|---|---|
| P4 | A at Shop A with its own pass | A | [`0x92e7341f…8848`](https://atlantic.pharosscan.xyz/tx/0x92e7341feefdb5b031884d67bfdfba61f0f09077ce0ae2c20aba9d7da8e78848) | approved, `Sponsored` |
| P5 | **Identity:** C carries A's signed pass in payerData | C | [`0xdde60a34…9636`](https://atlantic.pharosscan.xyz/tx/0xdde60a346850e0d7a08211f287280cf1228b380eb73fff15031c9fd169459636) | refused `BadVoucher` |
| P6 | **Call isolation:** call targets USDC | A | [`0xcb885da4…f58e`](https://atlantic.pharosscan.xyz/tx/0xcb885da46711d3f6f29050ea92eea836c5355166fc8cf112f9ff51d3c188f58e) | refused `TargetNotAllowed` |
| P7 | **Gas cap:** gas limit 300,001 | A | [`0x9cd3dfbd…1fd7`](https://atlantic.pharosscan.xyz/tx/0x9cd3dfbd7ce58041af50d8f1c9a2c30c3f979c4da1a03d98ced7119d0f6c1fd7) | refused `GasLimitTooHigh` |
| P8 | A at Shop B (uses its whole day budget) | A | [`0xcfc34d94…1ff8`](https://atlantic.pharosscan.xyz/tx/0xcfc34d941e8fd473ee050367847e8dc9ce71f2d62981920d6456e8fa76371ff8) | approved, `Sponsored` |
| P9 | **Shop budget:** A at Shop B again | A | [`0xceda66f9…9378`](https://atlantic.pharosscan.xyz/tx/0xceda66f96dda0da758bb32d3b4a3f80b6d385a63202d0f74cf03d75e96bf9378) | refused `ShopBudgetExhausted` |
| P10 | **Shop isolation:** A at Shop A still works | A | [`0xa6cbda61…3526`](https://atlantic.pharosscan.xyz/tx/0xa6cbda619ab59e986d9f5f95a369c9412dba128d2a6900acd3dd8b1eb9943526) | approved |

Setup:
- P2 register Shop A: [`0x12ecbf03…`](https://atlantic.pharosscan.xyz/tx/0x12ecbf03887a6d5b9f6e7ff1c90453527e5f04c38a1e77a42b9ab48e792addee)
- P3 register Shop B: [`0x65169f7f…`](https://atlantic.pharosscan.xyz/tx/0x65169f7fca84ac1096462ef6ae7d7bccc79abcbeb267ba158886fe33f8366f28)

## 4. Official warmup (rules Step 1): account C via FaucetSponsor

FaucetSponsor `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`. C is activated (`isExist = true`).

| Step | Tx | Result | Who paid |
|---|---|---|---|
| Valid sponsored tx | [`0xdb00e5225a0a5f3bbb1e30096330621ff7981167814816bf30d6df8e26ab81b2`](https://atlantic.pharosscan.xyz/tx/0xdb00e5225a0a5f3bbb1e30096330621ff7981167814816bf30d6df8e26ab81b2) | approved, 60,527 gas | FaucetSponsor vault; C's balance unchanged |
| Intentionally refused | [`0x6b81f0868e35b801865063f5f4931121783f8f9a61dc801e5b638106e9b29b01`](https://atlantic.pharosscan.xyz/tx/0x6b81f0868e35b801865063f5f4931121783f8f9a61dc801e5b638106e9b29b01) | declined (status 0) | C, 34,942 gas |

Details: [proof/WARMUP.md](proof/WARMUP.md).

## 5. Exact edges (free `checkPayment` calls on PharoShopSponsor, nothing sent)

| Request (A's own, at Shop A) | Answer |
|---|---|
| gas limit **300,000** (= cap) | approved |
| gas limit **300,001** | refused `GasLimitTooHigh` |
| max fee **1 gwei** (= cap) | approved |
| max fee **2 gwei** | refused `FeeTooHigh` |

Re-run any time: `npm run verify:edges` (no keys needed). The last saved result is in [proof/edges.json](proof/edges.json).

## 6. Snapshots and fee attribution

- Snapshots (balances, nonces, activation, quotas):
  - [initial](proof/snapshots/initial.json), taken before the organizers granted the ChallengeSponsor budgets
  - [before the proof](proof/snapshots/before-proof.json)
  - [after the proof](proof/snapshots/after-proof.json)
- Fee attribution from receipts, sender balances at block N−1 vs N, and the vault settlement record: [proof/FEE_ATTRIBUTION.md](proof/FEE_ATTRIBUTION.md). Every step: [proof/PROOF.md](proof/PROOF.md) and [proof/proof.json](proof/proof.json).

## Verify it yourself

You need git, Node.js 22+ and Foundry.

```bash
git clone --recurse-submodules https://github.com/Black-Samson/pharoshop.git
cd pharoshop && npm ci && npm run build:contracts
npm run verify-proof     # re-reads all 19 transactions above from chain + re-runs the 4 exact edges (no keys)
```

The last line should read: `All 19 transactions re-verified from chain, and the 4 exact edges hold.`

To reproduce the whole proof with **your own** assigned A/B/C accounts, fill in `.env` from `.env.example`, then:

```bash
npm run verify:all                  # dry run: every group previewed, nothing sent
npm run verify:all -- --broadcast   # sends into runs/mine/ (about 0.004 PHRS from C, 0.0005 from A, 0 from B)
```

Unit, fuzz and invariant tests (89): `cd contracts && forge test`. No keys or `.env` files are in this repository.
