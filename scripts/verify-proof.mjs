// Re-reads every transaction in proof/proof.json from Atlantic and checks each claim again.
// Free: reads only, no keys needed. Run: npm run verify-proof  [-- --file proof/proof.json]
import { existsSync, readFileSync } from 'node:fs';
import { passFor, runEdges } from './lib/edges.mjs';
import { decodeEventLog } from 'viem';
import {
  CHALLENGE_SPONSOR, SPONSOR_REGISTRY, challengeAbi, loadSponsorArtifact, makeClient, phrs, registryAbi, rpcUrl,
} from './lib/proof.mjs';

const argv = process.argv.slice(2);
const FILE = argv.includes('--file') ? argv[argv.indexOf('--file') + 1] : 'proof/proof.json';
const WARMUP = argv.includes('--warmup') ? argv[argv.indexOf('--warmup') + 1] : 'proof/warmup.json';
const proof = JSON.parse(readFileSync(FILE, 'utf8'));
const client = makeClient(rpcUrl());
const { abi } = loadSponsorArtifact();
const big = (x) => BigInt(x);

let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; return `${ok ? '✔' : '✘'} ${msg}`; };

const code = await client.getCode({ address: proof.sponsor.address });
console.log(`PharoShopSponsor ${proof.sponsor.address}: ${check(code && code.length > 2, 'has code on chain')}`);

const steps = ['deploy', 'direct', 'boundaries', 'control'].flatMap((s) => proof.stages[s]?.steps ?? []);
for (const s of steps) {
  const lines = [];
  const rc = await client.getTransactionReceipt({ hash: s.hash });
  const tx = await client.getTransaction({ hash: s.hash });
  const n = rc.blockNumber;
  lines.push(check(n === big(s.block), `block ${n}`));
  lines.push(check(rc.status === s.receipt.status, `status ${rc.status}`));
  lines.push(check(rc.gasUsed === big(s.receipt.gasUsed), `gasUsed ${rc.gasUsed}`));
  lines.push(check(tx.from.toLowerCase() === s.sender.address.toLowerCase(), `sent by ${s.from}`));

  const fee = rc.gasUsed * rc.effectiveGasPrice;
  const before = await client.getBalance({ address: s.sender.address, blockNumber: n - 1n });
  const after = await client.getBalance({ address: s.sender.address, blockNumber: n });
  const delta = after - before;
  lines.push(check(delta === big(s.sender.deltaWei), `sender change ${phrs(delta)}`));

  if (s.tx) {
    // 0x53 via ChallengeSponsor: who paid, quota change, vault change.
    const q = async (b) => client.readContract({ address: CHALLENGE_SPONSOR, abi: challengeAbi, functionName: 'remainingBudgetWei', args: [s.sender.address], blockNumber: b });
    const v = async (b) => client.readContract({ address: SPONSOR_REGISTRY, abi: registryAbi, functionName: 'lockedBalanceOf', args: [CHALLENGE_SPONSOR], blockNumber: b });
    const qd = (await q(n)) - (await q(n - 1n));
    const vd = (await v(n)) - (await v(n - 1n));
    const approved = s.outcome.startsWith('approved');
    lines.push(check(approved ? delta === 0n : -delta === fee, approved ? 'sender paid nothing' : 'sender paid the fee'));
    lines.push(check(approved ? qd === -(big(s.tx.gasLimit) * big(s.tx.maxFeePerGas)) : qd === 0n, `quota change ${phrs(qd)}`));
    lines.push(check(approved ? -vd === fee : vd === 0n, `vault change ${phrs(vd)}`));
  } else {
    lines.push(check(-delta === fee, 'sender paid the fee (normal transaction)'));
    if (s.outcome) {
      const sponsored = rc.logs.some((l) => { try { return decodeEventLog({ abi, ...l }).eventName === 'Sponsored'; } catch { return false; } });
      lines.push(check(sponsored === (s.outcome === 'approved'), sponsored ? 'Sponsored event (approved)' : 'no Sponsored event (refused)'));
    }
  }
  console.log(`\n${s.id} ${s.label}\n  ${s.hash}\n  ${lines.join('\n  ')}`);
  await new Promise((r) => setTimeout(r, 1_500)); // stay well under the public RPC limit (500 requests / 5 min)
}

// Official Step 1 warmup through FaucetSponsor (proof/warmup.json), if it was run.
let warmupTxs = 0;
if (existsSync(WARMUP)) {
  const w = JSON.parse(readFileSync(WARMUP, 'utf8'));
  console.log(`\nWarmup (${w.role}, ${w.wallet}) via FaucetSponsor:`);
  for (const [label, s, approved] of [['valid', w.valid, true], ['refused', w.rejected, false]]) {
    if (!s?.hash) { console.log(`  ${label}: ${check(false, 'no transaction hash in the file')}`); continue; }
    warmupTxs++;
    const rc = await client.getTransactionReceipt({ hash: s.hash });
    const n = rc.blockNumber;
    const fee = rc.gasUsed * rc.effectiveGasPrice;
    const delta = (await client.getBalance({ address: w.wallet, blockNumber: n })) - (await client.getBalance({ address: w.wallet, blockNumber: n - 1n }));
    const out = [
      check(rc.status === (approved ? 'success' : 'reverted'), `status ${rc.status}`),
      check(approved ? delta === 0n : delta === -fee, approved ? 'sender paid nothing (sponsor paid)' : `sender paid the fee ${phrs(fee)}`),
    ];
    console.log(`  ${label} ${s.hash.slice(0, 12)}…: ${out.join('  ')}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

// Exact-edge checks (free checkPayment calls on the deployed contract, nothing sent).
const payerData = await passFor({ sponsor: proof.sponsor.address, shopId: 1n, customer: proof.accounts.A });
if (payerData) {
  const e = await runEdges(client, { sponsor: proof.sponsor.address, shopId: 1n, customer: proof.accounts.A, payerData });
  console.log(`\nExact edges at block ${e.block} (A, ${e.action} at Shop A, free checkPayment):`);
  for (const r of e.results) console.log(`  ${check(r.pass, `${r.name}: ${r.got} (expected ${r.expect})`)}`);
} else {
  console.log('\nExact edges skipped: no pass for A at this sponsor (run npm run verify:edges with your OWNER key).');
}

console.log(failures ? `\n${failures} check(s) FAILED` : `\nAll ${steps.length + warmupTxs} transactions re-verified from chain${payerData ? ', and the 4 exact edges hold' : ''}.`);
process.exit(failures ? 1 : 0);
