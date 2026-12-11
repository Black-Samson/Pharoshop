// Re-reads every transaction in proof/proof.json from Atlantic and checks each claim again.
// Free: reads only, no keys needed. Run: npm run verify-proof  [-- --file proof/proof.json]
import { readFileSync } from 'node:fs';
import { decodeEventLog } from 'viem';
import {
  CHALLENGE_SPONSOR, SPONSOR_REGISTRY, challengeAbi, loadSponsorArtifact, makeClient, phrs, registryAbi, rpcUrl,
} from './lib/proof.mjs';

const argv = process.argv.slice(2);
const FILE = argv.includes('--file') ? argv[argv.indexOf('--file') + 1] : 'proof/proof.json';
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

console.log(failures ? `\n${failures} check(s) FAILED` : `\nAll ${steps.length} transactions re-verified from chain.`);
process.exit(failures ? 1 : 0);
