// Exact-edge checks on the deployed PharoShopSponsor (free checkPayment calls, nothing sent):
//   gas limit 300,000 approved vs 300,001 refused (GasLimitTooHigh)
//   max fee   1 gwei  approved vs 2 gwei  refused (FeeTooHigh)
// Run: npm run verify:edges                         (our deployment, keyless: uses the published demo pass)
//      npm run verify:edges -- --file runs/mine/proof.json   (your deployment: signs a pass with OWNER_PRIVATE_KEY)
// Writes <folder of --file>/edges.json (our proof/edges.json only with --save).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { passFor, runEdges } from './lib/edges.mjs';
import { makeClient, rpcUrl, signPass, toJson } from './lib/proof.mjs';

const argv = process.argv.slice(2);
const FILE = argv.includes('--file') ? argv[argv.indexOf('--file') + 1] : 'proof/proof.json';
const proof = JSON.parse(readFileSync(FILE, 'utf8'));
const sponsor = proof.sponsor?.address;
if (!sponsor) { console.error(`${FILE} has no deployed sponsor yet. Run the policy stage first.`); process.exit(1); }
const customer = proof.accounts.A;

let signer;
const key = (process.env.OWNER_PRIVATE_KEY || '').trim();
if (/^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
  const acct = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
  if (acct.address.toLowerCase() === String(proof.accounts.owner).toLowerCase()) signer = acct; // the shop's pass signer
}
const payerData = await passFor({ sponsor, shopId: 1n, customer, signer, signPass });
if (!payerData) {
  console.error('No pass for A at this sponsor: put the shop\'s OWNER_PRIVATE_KEY in .env (free, nothing is sent).');
  process.exit(1);
}

const client = makeClient(rpcUrl());
const e = await runEdges(client, { sponsor, shopId: 1n, customer, payerData });
console.log(`PharoShopSponsor ${sponsor} at block ${e.block}: caps gasLimit ${e.gasLimitCap}, maxFee ${e.maxFeeCap} wei`);
console.log(`Request: A's own ${e.action} at Shop A with A's pass (${signer ? 'freshly signed' : 'published demo pass'}). Free checkPayment, nothing sent.\n`);
for (const r of e.results) console.log(`  ${r.pass ? '✔' : '✘'} ${r.name.padEnd(30)} ${r.got.padEnd(16)} (expected ${r.expect})`);
// Our published proof/edges.json is only rewritten with --save; your own folder is always written.
const save = FILE !== 'proof/proof.json' || argv.includes('--save');
const out = join(dirname(FILE), 'edges.json');
if (save) writeFileSync(out, `${toJson({ checkedAt: new Date().toISOString(), ...e })}\n`);
const failed = e.results.filter((r) => !r.pass).length;
console.log(`${failed ? `\n${failed} edge check(s) FAILED.` : '\nAll 4 exact edges hold.'}${save ? ` Wrote ${out}` : ''}`);
process.exit(failed ? 1 : 0);
