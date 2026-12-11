# Submission checklist

Submission form: https://forms.gle/MZh3wVj4VYKg8qb36 ("Build Gasless on Pharos: Developer Challenge Submission Form").
Fields are listed in the order the form shows them. Copy each value into the form.

## Form fields

### 1. Email
Type it into the form yourself. It isn't stored in this public repository.

### 2. Your Name / Your Team Name
Type it yourself (for example your name, or "PharoShop").

### 3. Discord Username
Type it yourself. Join first: https://discord.com/invite/pharos

### 4. Telegram Username
Type it yourself. Join first: https://t.me/+Gh9CDywdjfVmY2Jk

### 5. Assigned Account B Public Address
```
0x5eAF7E6E509d8D0A343EF4539aCAECB09ceBE2C9
```

### 6. Share the Track
**Custom willPay Policy Contract** (Track 1)

### 7. Public GitHub Repo URL & Commit Hash
```
https://github.com/Black-Samson/pharoshop  @  <commit hash>
```
Use the latest commit on `main` at the time you submit. Get it with `git rev-parse HEAD`, or copy it from the GitHub commit list. Don't push anything after submitting.

### 8. What Did You Build? (2–3 sentences)
> PharoShop is a shop-pays-gas checkout for Pharos: customers pay a shop in test USDC and never need PHRS, because every payment is a native 0x53 sponsored transaction. Its reusable policy contract, PharoShopSponsor, runs 12 on-chain checks in willPay, including:
> - a shop-signed EIP-712 pass in payerData that must name the sender
> - per-customer daily limits
> - a per-shop daily gas budget, so one shop can't drain another
> - target, selector, value, gas-limit and fee caps
>
> Each refusal has a named reason (checkPayment) that wallets can show in plain words. It comes with 89 unit, fuzz and invariant tests, a dry-run-first staged boundary script, a keyless verify-proof re-checker, and a live read-only demo at https://pharoshop.vercel.app.

### 9. On-Chain Proof
Paste this (it fits a paragraph field):

```
Submission proof: https://github.com/Black-Samson/pharoshop/blob/main/SUBMISSION_PROOF.md
Full proof: https://github.com/Black-Samson/pharoshop/blob/main/proof/PROOF.md
Fee attribution: https://github.com/Black-Samson/pharoshop/blob/main/proof/FEE_ATTRIBUTION.md

Account B control (approved, sponsor paid, B balance unchanged):
https://atlantic.pharosscan.xyz/tx/0xf245b8a6b353a1eb2515a6055c60474b0c459bddef0bf3d73920db1fb3bdf567

Real 0x53 boundary cases via ChallengeSponsor:
S2 identity, C sends as an unauthorized stranger (declined: C has no quota; C paid): https://atlantic.pharosscan.xyz/tx/0x33777c429612b86e03ad9727f0de78827756be95216687e0a5b4af24b0d988dc
S3 wrong selector (declined, A paid): https://atlantic.pharosscan.xyz/tx/0xcd662b34d553404ad5af655134a174df14f30794e3caccbaaf556359d9e8d803
S4 gas limit over cap (declined, A paid): https://atlantic.pharosscan.xyz/tx/0x20054c8ec6e33078e5e61c854a3dbcb109ec8aecc6a9c00f234c189e8b47c346
S5 nonzero value (declined, A paid): https://atlantic.pharosscan.xyz/tx/0xb39ce173bfbcc242deeeaf8b7d55bcb3038c467694e54740d14243658afddb5a
S1 A approved baseline: https://atlantic.pharosscan.xyz/tx/0x16032d5425ac2c44f2441c3ae5c93e51f73d00e888610afd92f1286fb2eae61c
S6 app revert after approval (sponsor paid, quota used): https://atlantic.pharosscan.xyz/tx/0xb6a636d0716c5fa46c13355696e7ae163be9575255f41906578ff601dcf8eef2

Our policy contract PharoShopSponsor 0x344d7d63c90c2853f293eaec7f0592a1821c0d2d (deployed; vault unfunded, decisions shown via direct willPay calls):
P5 identity, C with A's pass -> BadVoucher: https://atlantic.pharosscan.xyz/tx/0xdde60a346850e0d7a08211f287280cf1228b380eb73fff15031c9fd169459636
P6 wrong target -> TargetNotAllowed: https://atlantic.pharosscan.xyz/tx/0xcb885da46711d3f6f29050ea92eea836c5355166fc8cf112f9ff51d3c188f58e
P7 gas cap -> GasLimitTooHigh: https://atlantic.pharosscan.xyz/tx/0x9cd3dfbd7ce58041af50d8f1c9a2c30c3f979c4da1a03d98ced7119d0f6c1fd7
P9 shop budget -> ShopBudgetExhausted: https://atlantic.pharosscan.xyz/tx/0xceda66f96dda0da758bb32d3b4a3f80b6d385a63202d0f74cf03d75e96bf9378
P10 other shop unaffected -> approved: https://atlantic.pharosscan.xyz/tx/0xa6cbda619ab59e986d9f5f95a369c9412dba128d2a6900acd3dd8b1eb9943526

Official warmup, Step 1 (C via FaucetSponsor):
valid, sponsor paid: https://atlantic.pharosscan.xyz/tx/0xdb00e5225a0a5f3bbb1e30096330621ff7981167814816bf30d6df8e26ab81b2
intentionally refused, C paid: https://atlantic.pharosscan.xyz/tx/0x6b81f0868e35b801865063f5f4931121783f8f9a61dc801e5b638106e9b29b01

Re-check all 19 from chain, no keys: npm run verify-proof
```

### 10. Please Confirm the Following before Submission
- [x] "My repo contains zero private keys or .env files." This is true. The full git history was scanned for all four keys and the Vercel token, with no matches, and no `.env` file was ever committed. Re-check just before you submit.
- [ ] "If accepted, Pharos may merge my code into PharosNetwork/examples with credit." This is your choice. The code is MIT licensed, so it allows this.

## Everything the rules ask for, and where it is

| Required (rules §7 and §4) | Where |
|---|---|
| Reusable source | `contracts/src/PharoShopSponsor.sol`, `contracts/src/interfaces/IPharosPayer.sol`, `scripts/lib/` |
| README: what, why, how to run | `README.md` |
| Boundary-verification script + exact commands | `scripts/verify-boundaries.mjs`; commands in README "Reproduce it" |
| Initial account and quota snapshots | `proof/snapshots/initial.json`, `proof/snapshots/before-proof.json`, `proof/snapshots/after-proof.json` |
| Confirmed tx hashes incl. Account B control | `proof/PROOF.md`, README proof tables (S7 = B's control) |
| At least 2 boundary receipts | 4 declined real 0x53 (S2–S5), plus 4 refusals on our own contract (P5, P6, P7, P9) |
| Fee-attribution write-up | `proof/FEE_ATTRIBUTION.md`, summary in README |
| Tests | `contracts/test/`: 89 unit, fuzz and invariant tests (`cd contracts && forge test`) |
| No keys | `.env` gitignored, history scanned |

## Other links

| | |
|---|---|
| Repository | https://github.com/Black-Samson/pharoshop |
| Live demo (read-only) | https://pharoshop.vercel.app (pay page `/shop/1`, shop page `/dashboard/1`) |
| Demo video | _paste the unlisted YouTube link after recording (script: `docs/DEMO_SCRIPT.md`)_ |
| PharoShopSponsor | `0x344d7d63c90c2853f293eaec7f0592a1821c0d2d` (deploy tx P1 `0xcbdd317e46038748c507989847b7a36ec94c5364d25cb2d0518b14b123dede0c`) |
| ChallengeSponsor (used for 0x53 cases) | `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` |
| Accounts A / B / C | `0xaDfa0CFC692C638dF3EA730fEF2B2D0C07359f8C` / `0x5eAF7E6E509d8D0A343EF4539aCAECB09ceBE2C9` / `0xf1B859a703177ca6EAbA8C46d68a5FB52CdF9ecC` |

## Before you press Submit

1. Record the video (`docs/DEMO_SCRIPT.md`), upload it as Unlisted, and paste the link above.
2. Run `npm run verify-proof`. It should end with "All 19 transactions re-verified from chain, and the 4 exact edges hold."
3. Open https://pharoshop.vercel.app/shop/1 and check that it loads.
4. Copy the latest commit hash into field 7.
5. Submit by **14 Dec 2026** (our internal deadline). The official window closes 17 Dec.
