// Signs demo shop passes for the web app with the owner key (the shops' pass signer) and writes
// web/src/data/passes.json. A pass is bound to one customer address, so publishing it is safe:
// nobody else can use it (willPay refuses with BadVoucher).
// Also copies the proof run's direct-call results into web/src/data/proof-activity.json.
// Run: npm run make-passes        (free, sends nothing)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadAccounts, signPass, toJson } from './lib/proof.mjs';

const proof = JSON.parse(readFileSync('proof/proof.json', 'utf8'));
const sponsor = proof.sponsor.address;
const acct = loadAccounts();
const validUntil = BigInt(Math.floor(Date.now() / 1000) + 30 * 86400);

const passes = { sponsor, validUntil: validUntil.toString(), signer: acct.owner.address, passes: {} };
for (const [key, shopId] of Object.entries(proof.sponsor.shops)) {
  for (const role of ['A', 'B']) {
    const customer = acct[role].address;
    passes.passes[`${shopId}:${customer.toLowerCase()}`] = {
      shopId, customer, role, payerData: await signPass(acct.owner, sponsor, BigInt(shopId), customer, validUntil),
    };
  }
  console.log(`signed passes for A and B at ${key} (shop ${shopId})`);
}

const activity = proof.stages.direct.steps.map((s) => ({
  id: s.id, label: s.label, from: s.from,
  // the shop named by the pass in payerData (the contract stops before reading it when it refuses early)
  shopId: BigInt(s.context.payerData.slice(0, 66)).toString(), outcome: s.outcome,
  reason: s.outcome === 'approved' ? null : s.preview.reason, hash: s.hash, block: s.block,
}));

// The real 0x53 steps (through ChallengeSponsor), for links from the web app's decision log.
const sponsored = ['boundaries', 'control'].flatMap((st) => proof.stages[st].steps.map((s) => ({
  id: s.id, label: s.label, from: s.from, outcome: s.outcome, hash: s.hash, block: s.block,
})));

mkdirSync('web/src/data', { recursive: true });
writeFileSync('web/src/data/passes.json', `${toJson(passes)}\n`);
writeFileSync('web/src/data/proof-activity.json', `${toJson({ accounts: proof.accounts, activity, sponsored })}\n`);
console.log(`valid until ${new Date(Number(validUntil) * 1000).toISOString()}. Wrote web/src/data/passes.json and proof-activity.json`);
