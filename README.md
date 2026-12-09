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
| `PharoShopSponsor` contract + tests | ⏳ in progress |
| Boundary-verification script + on-chain proof | ⏳ planned |
| TypeScript SDK (build, preflight and send `0x53`) | ⏳ planned |
| Small web app (customer pay page, shop page) | ⏳ planned |

## Docs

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
| Test USDC (Circle) | `0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B` |

Testnet only. No real funds. No keys are stored in this repository.
