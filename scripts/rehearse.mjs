// Local rehearsal of stages deploy and direct: sends them for real, but on a throwaway local chain.
// Anvil can't fork Atlantic (the Pharos RPC rejects its block-number format), so this starts a blank
// local chain with Atlantic's chain id, gives A/B/C their real Atlantic PHRS balances, and runs
// `verify-boundaries --local --broadcast` against it. Nothing is sent to Atlantic.
// Gas costs follow Ethereum's schedule here; the Atlantic dry run gives Atlantic's real estimates.
//
// Run: npm run rehearse      (output in proof/rehearsal/, gitignored)
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { numberToHex } from 'viem';
import { CHAIN_ID, loadAccounts, makeClient, rpcRaw, rpcUrl, phrs } from './lib/proof.mjs';

const PORT = 8546;
const LOCAL = `http://127.0.0.1:${PORT}`;
const OUT = 'proof/rehearsal';
const acct = loadAccounts();
const atlantic = makeClient(rpcUrl());

const anvil = spawn('anvil', ['--chain-id', CHAIN_ID.toString(), '--port', String(PORT), '--block-base-fee-per-gas', '1000000000', '--silent'], { stdio: 'ignore' });
const stop = () => { try { anvil.kill(); } catch { /* already gone */ } };
process.on('exit', stop);

try {
  for (let i = 0; ; i++) {
    const r = await rpcRaw(LOCAL, 'eth_chainId', []).catch(() => null);
    if (r?.result) break;
    if (i > 50) throw new Error('local chain did not start (is Foundry installed? see README)');
    await new Promise((res) => setTimeout(res, 200));
  }
  console.log(`Local rehearsal chain on ${LOCAL} (chain id ${CHAIN_ID}). Copying real balances from Atlantic:`);
  for (const role of ['owner', 'A', 'B', 'C']) {
    const real = await atlantic.getBalance({ address: acct[role].address });
    const bal = role !== 'owner' && real === 0n ? 19_979_000_000_000_000n : real;
    await rpcRaw(LOCAL, 'anvil_setBalance', [acct[role].address, numberToHex(bal)]);
    console.log(`  ${role.padEnd(5)} ${acct[role].address}  ${phrs(bal)}${bal !== real ? '  (has 0 on Atlantic: given 0.019979 test PHRS for the rehearsal only)' : ''}`);
  }
  rmSync(OUT, { recursive: true, force: true });
  for (const stage of ['deploy', 'direct']) {
    const r = spawnSync(process.execPath, ['scripts/verify-boundaries.mjs', '--stage', stage, '--broadcast', '--local', '--rpc', LOCAL, '--out', OUT], { stdio: 'inherit', env: process.env });
    if (r.status !== 0) throw new Error(`rehearsal stage ${stage} stopped (exit ${r.status})`);
  }
  console.log(`\nRehearsal complete. Results in ${OUT}/proof.json. Atlantic was not touched.`);
} finally {
  stop();
}
