// Initial account snapshot (rules: "initial account and quota snapshots").
// For each account key in .env: address, activated on chain (eth_getProof isExist),
// PHRS balance, nonce, test-USDC balance, all at one block number.
//
// Run: npm run snapshot                 (writes proof/snapshots/initial.json)
//      npm run snapshot -- --out NAME   (writes proof/snapshots/NAME.json)
//      add --force to overwrite an existing file
// Reads OWNER / ACCOUNT_A / ACCOUNT_B / ACCOUNT_C private keys (and optional RPC_URL)
// from .env. Only addresses are printed or saved, never keys. Empty keys are skipped.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { formatEther, formatUnits, parseAbi } from 'viem';
import { CHAIN_ID, DEFAULT_RPC, makeClient, rpcRaw } from './lib/tx53.mjs';

const USDC = '0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B'; // Circle test USDC, 6 decimals
const ROLES = [
  ['OWNER_PRIVATE_KEY', 'owner', 'deploys PharoShopSponsor, owns Shop A and Shop B, signs vouchers'],
  ['ACCOUNT_A_PRIVATE_KEY', 'A', 'customer with quota; boundary tests'],
  ['ACCOUNT_B_PRIVATE_KEY', 'B', 'control customer; one clean sponsored payment'],
  ['ACCOUNT_C_PRIVATE_KEY', 'C', 'zero-quota stranger; never given a voucher'],
];

const args = process.argv.slice(2);
const outName = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'initial';
const force = args.includes('--force');
const file = `proof/snapshots/${outName}.json`;
if (existsSync(file) && !force) {
  console.error(`${file} already exists. Add --force to overwrite it.`);
  process.exit(1);
}

const RPC = process.env.RPC_URL || DEFAULT_RPC;
const client = makeClient(RPC);
const usdcAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);

const accounts = [];
const skipped = [];
for (const [envKey, role, purpose] of ROLES) {
  const raw = (process.env[envKey] || '').trim();
  if (!raw) { skipped.push({ envKey, reason: 'empty in .env' }); continue; }
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) { skipped.push({ envKey, reason: 'not a 64-hex-character key' }); continue; }
  accounts.push({ role, purpose, address: privateKeyToAccount(raw.startsWith('0x') ? raw : `0x${raw}`).address });
}
if (!accounts.length) { console.error('No valid keys found in .env'); process.exit(1); }

const chainId = BigInt(await client.getChainId());
if (chainId !== CHAIN_ID) { console.error(`Wrong chain: ${chainId}, expected ${CHAIN_ID}`); process.exit(1); }
const block = await client.getBlock(); // pin every read to one block
const tag = `0x${block.number.toString(16)}`;

for (const a of accounts) {
  const [balance, nonce, usdc, proof] = await Promise.all([
    client.getBalance({ address: a.address, blockNumber: block.number }),
    client.getTransactionCount({ address: a.address, blockNumber: block.number }),
    client.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [a.address], blockNumber: block.number }),
    rpcRaw(RPC, 'eth_getProof', [a.address, [], tag]),
  ]);
  if (proof.error || typeof proof.result?.isExist !== 'boolean') {
    throw new Error(`eth_getProof for ${a.role} gave no isExist: ${proof.error?.message ?? 'missing field'}`);
  }
  Object.assign(a, {
    activated: proof.result.isExist,
    phrsWei: balance.toString(), phrs: formatEther(balance),
    nonce,
    usdcUnits: usdc.toString(), usdc: formatUnits(usdc, 6),
  });
}

const snapshot = {
  label: outName,
  takenAt: new Date(Number(block.timestamp) * 1000).toISOString(),
  chainId: Number(chainId),
  blockNumber: Number(block.number),
  blockHash: block.hash,
  usdcToken: USDC,
  notes: 'activated = eth_getProof(address).isExist at this block. Addresses only; no keys.',
  accounts,
  skipped,
};

console.log(`Block ${block.number} (${snapshot.takenAt})\n`);
console.table(accounts.map((a) => ({ role: a.role, address: a.address, activated: a.activated, PHRS: a.phrs, nonce: a.nonce, USDC: a.usdc })));
for (const s of skipped) console.log(`skipped ${s.envKey}: ${s.reason}`);

mkdirSync('proof/snapshots', { recursive: true });
writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`\nWrote ${file}`);
