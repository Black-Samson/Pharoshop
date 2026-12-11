# PharoShop demo video script (about 2 min 40 s)

Record at a normal speaking pace. Each scene lists **what to show on screen** and **what to say**.
Before recording:
- Open these tabs, in order:
  1. https://pharoshop.vercel.app/shop/1
  2. https://pharoshop.vercel.app/shop/2
  3. https://pharoshop.vercel.app/dashboard/2
  4. the README's proof table on GitHub
  5. one explorer link (S7)
- Open a terminal in the repo with `npm run verify-proof` typed but not run.
- Use a full-width laptop browser window, so the checkout card (left) and the "Contract decisions" log (right) are both visible.

Everything shown is real, live on Pharos Atlantic. Nothing in the video sends a transaction.

---

## 1. The problem (0:00–0:20)

**Show:** the pay page for Shop A: the blue price sign and the yellow "Gas paid by Shop A" ribbon.

**Say:**
> "A provisions shop in Lagos wants to take stablecoin payments. But on most chains, every customer first has to buy a gas token just to press pay. PharoShop fixes that on Pharos: the customer pays ten USDC, and the shop pays the gas, using Pharos native sponsored transactions, type 0x53."

## 2. The pay page (0:20–0:50)

**Show:**
- Point at "3 of 5 free payments left today" and "Not activated with this shop yet".
- Press **Activate with this shop**. The button turns green ("Activation approved · gas paid by Shop A"), and a green **Approved** entry appears in the log on the right.
- Press **Check again**, then **Pay 10 USDC**. A red **Refused** entry appears: `NotActivated`, "Activate with Shop A first…".

**Say:**
> "Each customer gets a signed pass from the shop and activates once. After that, payments are gasless. Our contract, PharoShopSponsor, decides on chain which requests the shop's gas vault covers. Every button here asks the live deployed contract for its real decision. Activation: approved, and the shop would pay the gas. Paying before activating: refused, with a plain message."

**Say (one honest line):**
> "This page only checks, it doesn't send: our own gas vault needs 20 PHRS that we didn't have. The real sponsored transactions are in the proof in a minute."

## 3. Refusals (0:50–1:30)

**Show:** click each **Try to break it** button in turn. Pause on each red log entry (rule name, plain reason, proof link):
1. "Use another wallet's pass": `BadVoucher`
2. "Call a different contract": `TargetNotAllowed`
3. "Ask for too much gas": `GasLimitTooHigh`
4. "Send PHRS along": `ValueNotAllowed`
5. "Offer a higher gas price": `FeeTooHigh`

Then switch to **Shop B** in the top bar and press **Activate with this shop**: `ShopBudgetExhausted`. Click its "Same refusal on chain (P9)" link to show the explorer.

**Say:**
> "Here's what the policy protects. A stranger copying someone else's pass: refused, because the pass is bound to one address. Asking the shop to pay gas for a different contract: refused. Inflating the gas limit, or sending value: refused. Twelve rules in total, each with a named reason the wallet can show in plain words. And each shop has its own daily budget. Shop B's is used up today, so Shop B is refused while Shop A still works. One shop can't drain another."

## 4. The on-chain proof (1:30–2:15)

**Show:**
- The shop page for Shop B: the vault "0 of 20 PHRS", then the on-chain decisions table.
- The README proof tables. Click S7 to open it on the explorer.
- The terminal: run `npm run verify-proof` and let it scroll to "All 19 transactions re-verified from chain, and the 4 exact edges hold."

**Say:**
> "The required evidence is on chain. Our contract was deployed to Atlantic and its decisions recorded directly: approvals, a forged identity, a wrong target, a gas cap and a shop budget. The real 0x53 boundary cases ran through the organizers' ChallengeSponsor: identity, wrong function, gas cap and value were declined, and those senders paid their own gas. Account B's clean control ran last: approved, B's balance unchanged, and its quota untouched until then. The fee-attribution write-up reconciles each fee from receipts and balances, not just the vault. And anyone can re-check all of it: verify-proof re-reads all nineteen transactions from the chain, including the official warmup, with no keys, and re-checks the exact gas and fee limits. Everything passes."

## 5. Reuse it (2:15–2:40)

**Show:** the README "Reuse it" section: the constructor block and the pass-signing snippet. Then briefly the 12-rules table.

**Say:**
> "To reuse it: deploy PharoShopSponsor with your token and caps, lock twenty PHRS in the registry, register your shops, and sign passes off-chain. The 0x53 encoder and pass signing are in the repo, with eighty-nine tests, a dry-run-first proof script and a local rehearsal. PharoShop: the customer pays in USDC, and the shop pays the gas. Thanks for watching."

---

## Checklist after recording

- Keep it under 3 minutes. Cut pauses while the RPC loads.
- Upload to YouTube as **Unlisted**. Put the link in `docs/SUBMISSION.md` and the form.
- No keys or `.env` on screen. The terminal should show only `npm run verify-proof` output.
