# PharoShop

> 🚧 **Work in progress**: an entry for the **Build Gasless on Pharos** developer challenge,
> **Track 1: Custom `willPay` Policy Contract**, on Pharos Atlantic Testnet (chain ID 688689).

PharoShop is a **shop-pays-gas checkout**. A shop funds one gas vault. Its customers activate
once, then pay the shop in test USDC **without ever paying gas**: every payment is a Pharos
native sponsored transaction (type `0x53`) whose gas is covered by the shop's sponsor contract.

The core is `PharoShopSponsor`, a reusable `willPay` policy that protects the shop's
sponsorship budget on chain:

- **Identity:** a shop-signed voucher in `payerData` must belong to the actual sender, so one
  customer can't borrow another's.
- **Call isolation:** only PharoShop's own `activate` / `pay` calls are sponsored, with zero
  value and a capped gas limit.
- **Per-customer limits:** a maximum number of sponsored payments per day, per shop.
- **Per-shop budgets:** a daily gas budget per shop, so one shop can't drain another.

Built with small shops in mind (think a Lagos provisions store) whose customers should never
need to buy a gas token just to pay.

## Status

| Part | State |
|---|---|
| Research on Pharos sponsored transactions ([docs/RESEARCH.md](docs/RESEARCH.md)) | ✅ done |
| `PharoShopSponsor` contract + tests (89 passing: unit, fuzz, invariant) | ✅ done |
| On-chain proof plan and PHRS budget ([docs/ONCHAIN_PLAN.md](docs/ONCHAIN_PLAN.md)) | ✅ done |
| `PharoShopSponsor` deployed to Atlantic ([`0x344d…0d2d`](https://atlantic.pharosscan.xyz/address/0x344d7d63c90c2853f293eaec7f0592a1821c0d2d)) | ✅ done (vault unfunded) |
| Boundary-verification script + on-chain proof ([proof/PROOF.md](proof/PROOF.md), [fee attribution](proof/FEE_ATTRIBUTION.md)) | ✅ done |
| TypeScript SDK (build, preflight and send `0x53`) | ⏳ planned |
| Small web app (customer pay page, shop page) | ⏳ planned |

## Honest status of the on-chain proof

**Our sponsor's gas vault is not funded.** A self-deployed sponsor needs about 20 PHRS locked in
the SponsorRegistry (the "water level" at a 1 gwei cap), or the network refuses every sponsored
transaction that names it. We don't have that: the only PHRS available is the small diagnostic
balance of the three assigned test accounts (about 0.02 each). So, as the challenge starter kit
allows, the proof works like this:

1. **`PharoShopSponsor` is tested locally** with 89 unit, fuzz and invariant tests covering all
   12 `willPay` rules.
2. **It is deployed to Atlantic**, and its `willPay` decisions are shown on chain by **calling it
   directly** in ordinary transactions: approvals record quota and emit `Sponsored`, refusals
   change nothing. In these the sender pays its own gas. They show the policy's decisions, not
   gas sponsorship.
3. **The required sponsored (type `0x53`) boundary cases run through the organizers'
   ChallengeSponsor**, where accounts A and B have quotas and C has none, followed by Account
   B's clean control transaction.

The contract is ready to sponsor live as soon as a vault is funded: the operator calls
`setVaultMaxGasPrice(1 gwei)` and `fundVault` with at least 20 PHRS, and nothing else changes.

> **Note on sponsor addresses:** the official rules' resource table lists `0x78e4…dA66`
> (TargetedSponsor) as the "core challenge sponsor". The starter kit says TargetedSponsor has
> no per-sender quota and isn't used for the A/B/C exercises; the A/B/C budgets live on
> ChallengeSponsor `0xfa21…431B`, which we confirmed on chain. We use ChallengeSponsor.

## On-chain proof (10 Dec 2026)

All 17 transactions behaved as expected, with no discrepancies. Full table: [proof/PROOF.md](proof/PROOF.md).

| Boundary (real 0x53 via ChallengeSponsor) | Tx | Result | Who paid the gas |
|---|---|---|---|
| A, normal sponsored call (baseline) | [0x16032d54…](https://atlantic.pharosscan.xyz/tx/0x16032d5425ac2c44f2441c3ae5c93e51f73d00e888610afd92f1286fb2eae61c) | approved | sponsor (A's balance unchanged) |
| **Identity:** C claims to be A in `payerData` | [0x33777c42…](https://atlantic.pharosscan.xyz/tx/0x33777c429612b86e03ad9727f0de78827756be95216687e0a5b4af24b0d988dc) | declined | C (sender) |
| **Call isolation:** A calls a non-allowed function | [0xcd662b34…](https://atlantic.pharosscan.xyz/tx/0xcd662b34d553404ad5af655134a174df14f30794e3caccbaaf556359d9e8d803) | declined | A (sender) |
| **Gas cap:** A asks for gas limit 300,001 | [0x20054c8e…](https://atlantic.pharosscan.xyz/tx/0x20054c8ec6e33078e5e61c854a3dbcb109ec8aecc6a9c00f234c189e8b47c346) | declined | A (sender) |
| **Value:** A sends 1 wei along | [0xb39ce173…](https://atlantic.pharosscan.xyz/tx/0xb39ce173bfbcc242deeeaf8b7d55bcb3038c467694e54740d14243658afddb5a) | declined | A (sender) |
| App reverts after approval | [0xb6a636d0…](https://atlantic.pharosscan.xyz/tx/0xb6a636d0716c5fa46c13355696e7ae163be9575255f41906578ff601dcf8eef2) | approved, app reverted | sponsor (quota still used) |
| **Account B control, last** | [0xf245b8a6…](https://atlantic.pharosscan.xyz/tx/0xf245b8a6b353a1eb2515a6055c60474b0c459bddef0bf3d73920db1fb3bdf567) | approved | sponsor (B's balance unchanged) |

Our own `PharoShopSponsor` made the same kinds of decisions on chain in 7 direct `willPay` calls (P4–P10 in PROOF.md):
- **approved:** A's own pass, three times
- **refused:** C carrying A's pass (`BadVoucher`), a USDC target (`TargetNotAllowed`), gas limit 300,001 (`GasLimitTooHigh`), and Shop B's spent budget (`ShopBudgetExhausted`) while Shop A still approved

Reproduce: see "How to run it" in [docs/ONCHAIN_PLAN.md](docs/ONCHAIN_PLAN.md).

## Docs

- [docs/ONCHAIN_PLAN.md](docs/ONCHAIN_PLAN.md): every on-chain action we plan, who pays and what it costs
- [docs/RESEARCH.md](docs/RESEARCH.md): what we verified about `0x53`, `willPay`, the SponsorRegistry and test USDC, with sources
- [docs/CHALLENGE.md](docs/CHALLENGE.md): the challenge rules we're building against
- [docs/DESIGN.md](docs/DESIGN.md): UI direction

## Network

| | |
|---|---|
| Network | Pharos Atlantic Testnet (chain ID `688689`, gas token PHRS) |
| RPC | `https://atlantic.dplabs-internal.com` |
| Explorer | https://atlantic.pharosscan.xyz |
| SponsorRegistry | `0x6971878D08a820dCd2ac83a879752788aDE4F6C5` |
| ChallengeSponsor (A/B/C quota exercises) | `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` |
| ReferenceApp (ChallengeSponsor's only allowed target) | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` |
| Test USDC (Circle) | `0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B` |

Testnet only. No real funds. No keys are stored in this repository.
