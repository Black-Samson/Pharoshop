// Official challenge Step 1 warmup (docs/CHALLENGE.md §3):
//   0. check the wallet is activated (exists on chain)
//   1. one valid sponsored 0x53 through the permissionless FaucetSponsor
//   2. one intentionally rejected request (gas limit above the daily faucet allowance)
// Then compare outcome, receipts and balances, and write proof/warmup.json.
//
// Run: npm run warmup               (dry run: checks + previews, sends nothing)
//      npm run warmup -- --broadcast (sends both transactions)
// Reads OWNER_PRIVATE_KEY (and optional RPC_URL) from .env. Never prints the key.
import { mkdirSync, writeFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { formatEther, formatGwei, parseAbi, toFunctionSelector } from 'viem';
import {
  CHAIN_ID, DEFAULT_RPC, FAUCET_SPONSOR, ONE_GWEI, SPONSOR_REGISTRY, registryAbi,
  makeClient, signSponsored, rpcRaw, isExist, previewWillPay, waitReceipt, txUrl,
} from './lib/tx53.mjs';

const BROADCAST = process.argv.includes('--broadcast');
const RPC = process.env.RPC_URL || DEFAULT_RPC;
const rawKey = (process.env.OWNER_PRIVATE_KEY || '').trim();
if (!/^(0x)?[0-9a-fA-F]{64}$/.test(rawKey)) {
  console.error('OWNER_PRIVATE_KEY is missing or not a 64-hex-character key in .env');
  process.exit(1);
}
const account = privateKeyToAccount(rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`);
const client = makeClient(RPC);

const faucetAbi = parseAbi([
  'function allowanceOf(address user) view returns (uint256 remainingWei, uint256 periodId)',
  'function currentPeriod() view returns (uint256)',
]);
const VALID_DATA = toFunctionSelector('currentPeriod()'); // harmless read-only call, 0 value
const VALID_GAS_LIMIT = 150_000n;
const REJECT_GAS_LIMIT = 15_000_000n; // 15M × 1 gwei = 0.015 PHRS > 0.01 PHRS daily allowance
const MAX_FEE = ONE_GWEI;              // base fee is 1 gwei; faucet vault cap is 20 gwei

const fmt = (wei) => `${formatEther(wei)} PHRS`;
const allowance = async (blockNumber) =>
  (await client.readContract({ address: FAUCET_SPONSOR, abi: faucetAbi, functionName: 'allowanceOf', args: [account.address], blockNumber }))[0];
const vault = (blockNumber) =>
  client.readContract({ address: SPONSOR_REGISTRY, abi: registryAbi, functionName: 'lockedBalanceOf', args: [FAUCET_SPONSOR], blockNumber });

async function snapshot() {
  const [balance, nonce, exists, allow, locked, cap, block] = await Promise.all([
    client.getBalance({ address: account.address }),
    client.getTransactionCount({ address: account.address, blockTag: 'pending' }),
    isExist(RPC, account.address),
    allowance(),
    vault(),
    client.readContract({ address: SPONSOR_REGISTRY, abi: registryAbi, functionName: 'maxGasPriceOf', args: [FAUCET_SPONSOR] }),
    client.getBlockNumber(),
  ]);
  return { block, balance, nonce, exists, faucetAllowance: allow, faucetVaultLocked: locked, faucetVaultCap: cap };
}

/** All 0x53 txs in a block that name `payer`, with their fee (settlement record). */
async function sponsoredFeesInBlock(blockNumber, payer) {
  const r = await rpcRaw(RPC, 'eth_getBlockByNumber', [`0x${blockNumber.toString(16)}`, true]);
  const txs = (r.result?.transactions ?? []).filter(
    (t) => t.type === '0x53' && t.payer && t.payer.toLowerCase() === payer.toLowerCase(),
  );
  let total = 0n;
  const items = [];
  for (const t of txs) {
    const rc = await client.getTransactionReceipt({ hash: t.hash });
    const fee = rc.gasUsed * rc.effectiveGasPrice;
    items.push({ hash: t.hash, status: rc.status, gasUsed: rc.gasUsed, fee });
    total += fee; // a payer owes gasUsed × price for every accepted 0x53 naming it
  }
  return { count: txs.length, items, total };
}

async function step(label, gasLimit, expectApproved) {
  console.log(`\n--- ${label} ---`);
  const nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' });
  const tx = {
    chainId: CHAIN_ID, nonce, maxPriorityFeePerGas: 0n, maxFeePerGas: MAX_FEE, gasLimit,
    to: FAUCET_SPONSOR, value: 0n, data: VALID_DATA, payer: FAUCET_SPONSOR, payerData: '0x',
  };
  const preview = await previewWillPay(RPC, { sender: account.address, payer: FAUCET_SPONSOR, tx });
  console.log(`preview: willPay → ${preview.willing ? 'APPROVE' : 'DECLINE'} (${preview.reason})`);
  console.log(`gasLimit ${gasLimit} × ${formatGwei(MAX_FEE)} gwei = reserves ${fmt(gasLimit * MAX_FEE)}`);
  const result = { label, gasLimit, maxFeePerGas: MAX_FEE, nonce, preview, expectApproved };
  if (preview.willing !== expectApproved) console.log('WARNING: preview does not match what this step expects');
  if (!BROADCAST) return { ...result, sent: false };

  const allowanceBefore = await allowance();
  const { raw, hash } = await signSponsored(account, tx);
  const sent = await rpcRaw(RPC, 'eth_sendRawTransaction', [raw]);
  if (sent.error) {
    console.log(`RPC refused before inclusion: ${sent.error.message}`);
    return { ...result, sent: true, admission: 'rejected', rpcError: sent.error.message };
  }
  console.log(`sent ${hash}`);
  const rc = await waitReceipt(client, hash);
  if (!rc) return { ...result, sent: true, admission: 'accepted', hash, receipt: null, note: 'no receipt before timeout' };

  const n = rc.blockNumber;
  const [senderBefore, senderAfter, vaultBefore, vaultAfter, allowanceAfter, txBody] = await Promise.all([
    client.getBalance({ address: account.address, blockNumber: n - 1n }),
    client.getBalance({ address: account.address, blockNumber: n }),
    vault(n - 1n), vault(n), allowance(),
    rpcRaw(RPC, 'eth_getTransactionByHash', [hash]),
  ]);
  const fee = rc.gasUsed * rc.effectiveGasPrice;
  const senderDelta = senderAfter - senderBefore;
  const vaultDelta = vaultAfter - vaultBefore;
  const block = await sponsoredFeesInBlock(n, FAUCET_SPONSOR);
  const paidBy = senderDelta === 0n ? 'sponsor (FaucetSponsor vault)' : (-senderDelta === fee ? 'sender' : 'unclear');
  const out = {
    ...result, sent: true, admission: 'accepted', hash, explorer: txUrl(hash),
    receipt: {
      block: n, type: rc.type, status: rc.status, gasUsed: rc.gasUsed, effectiveGasPrice: rc.effectiveGasPrice,
      fee, logs: rc.logs.length, payerInTxBody: txBody.result?.payer ?? null,
    },
    sender: { before: senderBefore, after: senderAfter, delta: senderDelta },
    faucetVault: { before: vaultBefore, after: vaultAfter, delta: vaultDelta },
    faucetAllowance: { before: allowanceBefore, after: allowanceAfter, delta: allowanceAfter - allowanceBefore },
    settlementInBlock: {
      sponsoredTxsNamingFaucet: block.count,
      sumOfTheirFees: block.total,
      vaultDrop: -vaultDelta,
      items: block.items,
    },
    paidBy,
  };
  console.log(`receipt: status ${rc.status}, gasUsed ${rc.gasUsed}, effectiveGasPrice ${formatGwei(rc.effectiveGasPrice)} gwei, fee ${fmt(fee)}`);
  console.log(`sender balance change: ${fmt(senderDelta)}   faucet vault change: ${fmt(vaultDelta)}   allowance change: ${fmt(allowanceAfter - allowanceBefore)}`);
  console.log(`block ${n}: ${block.count} sponsored tx(s) named FaucetSponsor, fees ${fmt(block.total)}, vault dropped ${fmt(-vaultDelta)}`);
  console.log(`=> gas paid by: ${paidBy}   ${txUrl(hash)}`);
  return out;
}

const before = await snapshot();
console.log(`Wallet ${account.address}`);
console.log(`activated (exists on chain): ${before.exists}   balance ${fmt(before.balance)}   nonce ${before.nonce}`);
console.log(`FaucetSponsor allowance left today: ${fmt(before.faucetAllowance)}   vault ${fmt(before.faucetVaultLocked)} (cap ${formatGwei(before.faucetVaultCap)} gwei)`);
if (!before.exists) {
  console.log('\nNot activated: this wallet has never held PHRS. Get PHRS from the Atlantic faucet first, then rerun.');
  process.exit(1);
}
if (BROADCAST && before.faucetAllowance < VALID_GAS_LIMIT * MAX_FEE) {
  console.log('\nFaucet allowance for today is too low for the valid step. Try again tomorrow (UTC).');
  process.exit(1);
}
if (!BROADCAST) console.log('\nDRY RUN: previews only. Add --broadcast to send.');

const valid = await step('Step 1/2: valid sponsored tx (FaucetSponsor.currentPeriod())', VALID_GAS_LIMIT, true);
const rejected = await step('Step 2/2: intentionally rejected (gas limit above the daily allowance)', REJECT_GAS_LIMIT, false);
const after = await snapshot();

const report = { generatedAt: new Date().toISOString(), rpc: RPC, wallet: account.address, broadcast: BROADCAST, before, valid, rejected, after };
mkdirSync('proof', { recursive: true });
const file = BROADCAST ? 'proof/warmup.json' : 'proof/warmup-dryrun.json';
writeFileSync(file, JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
console.log(`\nWrote ${file}`);
