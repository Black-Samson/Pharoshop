# PharoShop — prompts to paste into Claude Code, in order

How to use this file:
- Open your WSL terminal, `cd` into the `pharoshop` folder, run `claude`.
- Paste **one phase at a time**. Wait until it's finished and you've checked
  the "You check" list before moving on.
- If something breaks, paste the error back and say: "Fix this, then explain simply
  what went wrong."
- Start a fresh Claude Code session (`/clear`) between phases. It re-reads CLAUDE.md
  every time, so it won't lose the plan.

Timeline: Phase 0–2 → Dec 10 · Phase 3 → Dec 11–12 · Phase 4–5 → Dec 13 ·
Phase 6–7 → Dec 14 · Phase 8 → Dec 15 · Phase 9 → Dec 16 · Dec 17 spare.

---

## Phase 0 — Research (no code yet)

```
Read CLAUDE.md and docs/CHALLENGE.md fully.

Do research only, no project code yet:
1. Find and read the official Pharos sponsored transaction spec
   (PharosNetwork/pharos-proposal, proposals/sponsored_transaction.md) and the official
   "Build Gasless on Pharos" starter kit / FaucetSponsor example if you can find them.
2. Find the official Atlantic Testnet RPC URL, block explorer URL, SponsorRegistry address,
   and the exact willPay / PaymentContext interface.
3. Check every item under "Technical facts" in CLAUDE.md. Mark each one confirmed,
   corrected, or unknown.
4. Read the Circle test USDC contract on Atlantic via RPC: symbol, decimals, and whether
   permit (EIP-2612) and transferWithAuthorization (EIP-3009) exist.
5. Answer: (a) can a never-seen account send a sponsored 0x53? if not, what is the cleanest
   activation workaround? (b) can willPay write state (reserve quota)? (c) can our pay()
   function credit back unused gas to the shop budget?
6. Check docs/CHALLENGE.md for any rule our design breaks.

Write everything to docs/RESEARCH.md with links. Then tell me in plain language:
what's confirmed, what changed in our plan, and anything you need from me.
Commit with "docs: add phase 0 research".
```

**You check:** docs/RESEARCH.md exists. Read the plain-language summary. If it says the
plan must change, paste that summary to me (in the Claude chat) before continuing.

---

## Phase 1 — Set up the project

```
Set up the repo following the layout in CLAUDE.md:
- contracts/ as a Foundry project (install Foundry inside WSL if missing, and tell me
  the exact commands you ran)
- sdk/ and scripts/ as TypeScript (Node 20+, viem preferred)
- web/ as Vite + React + TypeScript (empty starter page only for now)
- .gitignore (must include .env, node_modules, out, cache, broadcast)
- .env.example with: RPC_URL, CHAIN_ID=688689, USDC_ADDRESS, SPONSOR_REGISTRY,
  SHOP_A_KEY, SHOP_B_KEY, CUSTOMER_KEY, STRANGER_KEY, DEPLOYER_KEY (empty values)
- a first README.md with the project name, one-paragraph pitch, and "work in progress"

Make several small commits (chore: init foundry, chore: init sdk, etc.).
Then give me numbered steps to create my .env file and which wallet keys go where.
Remind me: testnet-only wallets, never share keys, CUSTOMER and STRANGER wallets
must have 0 PHRS.
```

**You check:** `.env` exists locally and is NOT on GitHub. Wallets: Deployer, Shop A and
Shop B have PHRS. Customer has test USDC and 0 PHRS. Stranger has nothing.

---

## Phase 2 — Prove one sponsored transaction works

```
Before building our own contract, prove the basics work for us:
send ONE sponsored type 0x53 transaction on Atlantic from the CUSTOMER wallet (0 PHRS),
with gas paid by the official example sponsor (FaucetSponsor or whatever the starter kit
provides). Use the facts in docs/RESEARCH.md.

Write it as sdk/src/tx0x53.ts (encode, sign, send) + scripts/hello-sponsored.ts.
Print: tx hash, explorer link, who paid gas, customer PHRS balance before and after.
If it fails, diagnose (80004? water level? wrong field order?) and fix.
Add a short "Hello sponsored tx" section to docs/RESEARCH.md with the hash.
Commit in small steps. Explain the result to me simply.
```

**You check:** open the explorer link. The customer's PHRS should still be 0.

---

## Phase 3 — The PharoShop contract + tests

```
Build contracts/src/PharoShopSponsor.sol following the "Design" section of CLAUDE.md,
adjusted by anything docs/RESEARCH.md changed.

Requirements:
- implements willPay(PaymentContext) and ERC-165 exactly as the spec requires
- registerShop, fundVault helper (or documented registry call), activate, pay,
  pauseShop, setLimits, withdraw
- per-customer daily limit per shop, per-shop daily gas budget, target/selector scope,
  gasLimit cap, fair accounting (credit back unused reservation) if research confirmed
  it's possible
- clear custom errors and events for every rule
- NatSpec comments in plain English

Tests in contracts/test/: one test per willPay rule (allowed + refused), fuzz tests for
the limits, and an invariant test that a shop's spent budget never exceeds its daily
budget and one shop can't spend another's budget.

Run forge test and show me the summary. Commit contract and tests separately
(feat: ..., test: ...). Then explain each rule in one plain sentence.
```

**You check:** all tests pass. Read the plain-sentence rule list. Does it match what
you'd want as a shop owner?

---

## Phase 4 — Deploy and fund

```
Write contracts/script/Deploy.s.sol and scripts/setup.ts that:
1. deploys PharoShopSponsor to Atlantic
2. registers it as a payer in SponsorRegistry and funds the vault above the water level
3. registers Shop A ("Mama Tee's Provisions", limit 5/day, normal budget)
   and Shop B ("Kunle Phones", tiny budget so we can show it running out)
4. saves all addresses to deployments/atlantic.json

Print explorer links for every step. Verify the contract source on the explorer if
Atlantic supports it. Commit (feat: deploy script, chore: atlantic deployment).
Tell me how much PHRS was used and what's left in the vault.
```

---

## Phase 5 — The on-chain proof (the 40%)

```
Build scripts/proof.ts that runs all 8 scenarios listed under "Proof we must produce"
in CLAUDE.md, live on Atlantic, using the deployed contract.

For each scenario record: what was tried, expected result, actual result, tx hash
(or the exact rejection error for refused ones), explorer link, customer PHRS before/after,
who paid gas (from the receipt), and quota counters before/after.

Write proof/proof.json and a readable proof/PROOF.md table.
Then build scripts/verify-proof.ts that re-checks every hash from the chain and prints
PASS/FAIL per scenario, so judges can reproduce it with one command.

For scenario 4, set the customer's limit low enough that it's quick to hit.
For scenario 8, show the maths: reserved vs actually charged vs vault settlement.
Commit in small steps. Show me the PROOF.md table and explain it simply.
```

**You check:** every row says PASS. Click 2–3 explorer links yourself.

---

## Phase 6 — The SDK (reusability, 20%)

```
Turn sdk/ into a small reusable TypeScript package other apps could install:
- createPharoShopClient({ rpcUrl, sponsorAddress, usdcAddress })
- activate(shopId), pay(shopId, amount, orderId)
- preflight(shopId, customer, amount): runs the same checks as willPay off-chain and
  returns a clear reason before sending (e.g. "daily limit reached")
- getQuota(shopId, customer), getShopBudget(shopId), getVaultHeadroom()
Add a short sdk/README.md with a 15-line example, plus unit tests.
Make scripts/proof.ts use the SDK. Commit in small steps.
```

---

## Phase 7 — The web app (UX, 15%)

```
Read docs/DESIGN.md and follow it exactly (palette, fonts, layout, copy rules,
the one orchestrated moment). Build web/ with three pages using the SDK:

1. /shop/:id — customer pay page: shop name, price as the signboard, yellow
   "Gas paid by <shop>" ribbon, quota left, "Activate with this shop" (first time) or
   "Pay 10 USDC", currency selector (USD, EUR, GBP, NGN, KES) showing approximate value
   with rate source and time. Payment always settles the exact USDC amount.
   For the demo, the customer key can come from a local burner wallet in the browser;
   say clearly in the UI that it's a testnet demo wallet.
2. /dashboard/:id — shop view: QR code for the counter linking to /shop/:id, gas budget
   left today, vault headroom vs water level, today's payments with explorer links.
3. /proof — reads proof/proof.json and shows the scenario table with links.

Clear errors from preflight in plain words (see DESIGN.md). Works at 360px wide.
Deploy to Vercel (free) and give me the steps. Commit page by page.
Take screenshots if you can and fix anything that looks off.
```

---

## Phase 8 — README and docs

```
Rewrite README.md as a polished open-source README:
- one-line pitch + the problem (shop customers shouldn't need a gas token)
- how it works: activate once, run gasless afterwards (simple diagram, Mermaid)
- the quota rules in a table
- live proof table copied from proof/PROOF.md with explorer links, plus
  "reproduce it: npm run verify-proof"
- deployed addresses, live demo link
- quickstart (clone, .env, test, deploy, proof)
- "Reuse it in your app" section with the SDK example
- how it maps to each judging criterion (40/25/20/15)
- limitations and honest notes (e.g. activation workaround, anything unverified)
Also write docs/ARCHITECTURE.md. Commit (docs: ...).
```

---

## Phase 9 — Demo video + submission

```
Write docs/DEMO_SCRIPT.md: a 2–3 minute video script with exactly what to show on screen
and what to say, in this order: problem → shop sets up → customer activates with 0 PHRS
→ 3 gasless payments → limit reached refused → stranger refused → wrong target refused
→ Shop B budget exhausted while Shop A still works → proof page + verify-proof run →
"reuse it" SDK snippet.
Then write docs/SUBMISSION.md: a checklist of everything the submission form needs
(repo link, demo link, video link, contract addresses, proof hashes, track) with
the values filled in from the repo.
```

**You do:** record the video (OBS or your phone screen recorder), upload to YouTube
(unlisted), fill the submission form using docs/SUBMISSION.md. Submit by Dec 16 —
keep Dec 17 as spare.
