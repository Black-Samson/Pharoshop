# PharoShop — project brief for Claude Code

Read this file fully before doing anything in this repo. It is the source of truth
for what we are building, the challenge rules, and how we work.

## Who you are working with

- The owner (Odefunso, GitHub: Black-Samson) is **not a coder**. He builds by prompting you.
- After every task, explain **in 3–6 short plain-language bullets** what you did, why,
  and what he should check. No jargon without a one-line explanation.
- When you need him to do something by hand (faucet, wallet, paste a key into `.env`),
  give numbered steps, one action per step.
- Environment: Windows + **WSL2 Ubuntu** (run everything inside WSL), Node via nvm,
  Foundry for Solidity. Free-tier tools only.

## What PharoShop is

A **shop-pays-gas checkout** on Pharos Atlantic Testnet using Pharos **native sponsored
transactions (type 0x53)**.

- A shop registers and funds a gas vault once.
- A customer scans the shop's QR code and **activates once** with that shop.
- After that, the customer pays the shop in **test USDC** with **0 PHRS** in their wallet.
  The shop's sponsor contract pays the gas.
- **On-chain quota protection**:
  1. per customer: max N sponsored payments per day per shop (default 5)
  2. per shop: daily gas budget; one shop cannot drain another shop's budget
  3. scope: only PharoShop actions are sponsored (activate / pay to a registered shop) —
     any other target or function is refused
  4. fair accounting: quota is charged for gas **actually used**, not just the worst case
     (see "Design" below; verify it is possible before relying on it)

Target audience story: small shops in Africa (e.g. a Lagos provisions store) whose
customers should never have to buy a gas token to pay.

## The challenge (rules we know)

"Build Gasless on Pharos: Developer Challenge" by @pharos_network.

- Brief: *Create a reusable sponsorship tool or app on Atlantic Testnet and prove its
  quota protection on-chain. Activate once, run gasless afterwards.*
- Dates: 7–17 Dec 2026. Prize: 1,500 PROS for the top 5 submissions. Solo allowed.
- Known tracks: Track 1 = Custom willPay Policy Contract; Track 2 = integration tooling
  (SDK / CLI). **PharoShop targets Track 1**, with an SDK + app as the integration story.
- Judging weights (as quoted by other entrants):
  - Correctness & gasless proof — 40%
  - Quota & abuse protection — 25%
  - Reusability & integration — 20%
  - UX & polish — 15%
- Full official rules: see `docs/CHALLENGE.md` (owner pastes the Notion text there).
  **If anything in this file conflicts with `docs/CHALLENGE.md`, the challenge doc wins.**

Everything we build must serve those four scores, in that order of priority.
The on-chain proof is the main event. UI is polish, not the core.

## Technical facts (verify each against the official spec before relying on it)

Official spec: `PharosNetwork/pharos-proposal` → `proposals/sponsored_transaction.md`.
Also look for the official challenge starter kit and the `FaucetSponsor` example.

- Atlantic Testnet chain ID **688689**. Gas token **PHRS**. (PROS is the mainnet token — not used here.)
- Type 0x53 is **not** ERC-4337 and **not** EIP-7702. The sender stays `msg.sender` and pays
  any `value`; a payer funds gas from a **SponsorRegistry** vault.
- If the payer is a contract, the protocol calls `willPay(PaymentContext)` on it
  (selector / ERC-165 id reported as `0x1e0cf379`), with the sender as the caller.
- PaymentContext field order reported by other builders:
  `(chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas, calls, payerData)`.
  The starter kit reportedly mislabels field 4 as `contextFlags`; it is the **gas limit**.
- Sender digest reported as `keccak256(0x53 || rlp(first 11 fields))`; EOA payer data is
  65 bytes `r||s||yParity`.
- Known traps found by others:
  - A 0x53 from an account the chain has **never seen** is refused at admission
    (`errcode 80004, INVALID_ACCOUNT_ADDRESS`). Our activation flow must handle this.
  - The node refuses 0x53s naming a payer whose vault is **below the water level**.
    Keep the vault funded above it and show headroom in the dashboard.
  - FaucetSponsor charges allowance for the full **gas limit**; the registry settles
    only **gas used**. willPay runs *before* execution, so it cannot know gas used.
  - The EIP does not define "activation"; we define it ourselves (below).

## Payment coin

- Prices and payments are in **Circle test USDC** on Atlantic:
  `0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B` (address published by Circle; faucet:
  faucet.circle.com → USDC → Pharos Testnet). A different "TEST USDC" (`0xB691…6A2c`)
  seen in one repo was deployed by that project itself — **do not use it**.
- Before hardcoding, confirm on-chain via RPC: `symbol()`, `decimals()` (expect 6), and
  whether it supports EIP-2612 `permit` and/or EIP-3009 `transferWithAuthorization`.
- Prices are always set in USDC (e.g. 10 USDC). A currency selector shows an
  **approximate** display value in USD, EUR, GBP, NGN, KES (5 max), with the rate source
  and time shown. Checkout always settles the exact USDC amount; rates are display-only
  and must never affect payment. Use a free, keyless rate API that includes NGN
  (e.g. open.er-api.com); treat 1 USDC ≈ 1 USD for display and say so in the UI.

## Design (preferred, confirm feasibility in Phase 0)

Contract `PharoShopSponsor` is both the **policy (willPay)** and the **app contract**.

- `registerShop(name, payoutAddress, dailyGasBudget, perCustomerDailyLimit)` — shop owner.
- Shop funds the sponsor's vault in SponsorRegistry (via the official registry calls).
- **Activate once**: customer sends a sponsored 0x53 calling
  `activate(shopId, permitSignature)` → records the customer for that shop and sets the
  USDC allowance via `permit` (so activation itself needs no PHRS). If 80004 blocks
  never-seen accounts, find the cleanest documented workaround and explain it honestly
  in the README (e.g. the shop's onboarding "touches" the account first).
- **Run gasless afterwards**: customer sends sponsored 0x53 calling
  `pay(shopId, amount, orderId)` → `transferFrom(customer → shop payout)`, emits
  `Paid(shopId, customer, amount, orderId)`.
- `willPay` checks, in order: correct chain; exactly one call; target is this contract;
  selector is `activate` (only if not yet activated) or `pay` (only if activated);
  shop exists and is not paused; customer under daily limit; gasLimit ≤ a sane cap;
  shop budget covers worst case (gasLimit × maxFeePerGas). It **reserves** the worst case.
- **Fair accounting**: inside `pay`/`activate`, measure gas used and credit the unused
  reservation back to the shop's daily budget. Verify this works on Atlantic; if not,
  fall back to worst-case reservation with a tight gasLimit cap and document why.
- Owner/shop controls: pause shop, change limits, withdraw. Custom errors with clear names
  (`NotActivated`, `DailyLimitReached`, `ShopBudgetExhausted`, `TargetNotAllowed`, …).

## Proof we must produce (the 40%)

`scripts/proof` runs these on Atlantic and writes `proof/PROOF.md` + `proof/proof.json`
with tx hashes, explorer links, balances before/after, and who paid gas (read from receipts):

1. Shop registers and funds vault.
2. Customer (0 PHRS) activates — sponsored.
3. Customer makes 3 gasless payments — sponsored; customer PHRS stays 0.
4. Over-limit payment (limit set low for demo) — **rejected**.
5. Sponsored call to a non-PharoShop target — **rejected**.
6. Stranger (not activated) tries to pay — **rejected**.
7. Shop B with exhausted budget — **rejected**, Shop A unaffected.
8. Quota accounting reconciles: on-chain counters match receipts (gas used × price).

Also `scripts/verify-proof` re-checks every hash from chain so judges can reproduce it.

## Repo layout

```
contracts/        Foundry project (src/, test/, script/)
sdk/              TypeScript SDK: build/sign 0x53, activate(), pay(), preflight(), quota reads
scripts/          proof, verify-proof, deploy helpers
web/              customer pay page, shop dashboard, live proof page (Vite + React + TS)
proof/            PROOF.md, proof.json (generated)
docs/             CHALLENGE.md, RESEARCH.md, DESIGN.md, ARCHITECTURE.md
```

## How we work

- **Small, conventional commits** (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), one logical
  change each. Many small commits are preferred over a few big ones.
- Detailed README in the style of a polished open-source repo: what it is, why, live proof
  table, architecture diagram, quickstart, how to reuse the contract/SDK, limitations.
- **Never commit secrets.** Keys live only in `.env` (gitignored); keep `.env.example`
  updated. Testnet keys only. Never print private keys in output.
- Don't invent facts about Pharos. If something is unclear, check the spec, read the
  chain, or ask the owner. Write findings into `docs/RESEARCH.md`.
- Tests before deploy: unit + fuzz tests for every willPay rule.
- UI must follow `docs/DESIGN.md`.
