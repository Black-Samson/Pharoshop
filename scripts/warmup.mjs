// Official challenge Step 1 warmup (docs/CHALLENGE.md §3):
//   0. check the wallet is activated (exists on chain)
//   1. one valid sponsored 0x53 through the permissionless FaucetSponsor
//   2. one intentionally rejected request (asks for more than the allowance left today)
// Then compare outcome, receipts and balances, and write proof/warmup.json.
//
// FaucetSponsor reserves gasLimit × maxFeePerGas from the sender's daily allowance (0.01 PHRS).
// Step 1 uses a gas limit that reserves almost all of it (the sponsor pays only gasUsed), so step 2
// is refused with a small gas limit: a declined 0x53 is included and the sender pays its gasUsed,
// so the most step 2 can cost is 100,000 gas × 1 gwei = 0.0001 PHRS.
//
// Run: npm run verify:warmup                     (dry run as C: checks + previews, sends nothing)
//      npm run verify:warmup -- --broadcast      (sends both transactions)
//      add --account A|C|owner to choose the key (default C). B is refused: it stays clean.
//      add --out DIR to write DIR/warmup.json (default proof/)
// Reads the key (and optional RPC_URL) from .env. Never prints the key.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { formatEther, formatGwei, parseAbi, toFunctionSelector } from 'viem';
import {
  CHAIN_ID, DEFAULT_RPC, FAUCET_SPONSOR, ONE_GWEI, SPONSOR_REGISTRY, registryAbi,
  makeClient, signSponsored, rpcRaw, isExist, previewWillPay, waitReceipt, txUrl,
} from './lib/tx53.mjs';

const BROADCAST = process.argv.includes('--broadcast');
const RPC = process.env.RPC_URL || DEFAULT_RPC;
const argv = process.argv.slice(2);
const ROLE = argv.includes('--account') ? argv[argv.indexOf('--account') + 1] : 'C';
const KEY_ENV = { owner: 'OWNER_PRIVATE_KEY', A: 'ACCOUNT_A_PRIVATE_KEY', C: 'ACCOUNT_C_PRIVATE_KEY' }[ROLE];
if (!KEY_ENV) {
  console.error(`--account ${ROLE}: use A, C or owner. B is kept clean for its one control transaction.`);
  process.exit(1);
}
const rawKey = (process.env[KEY_ENV] || '').trim();
if (!/^(0x)?[0-9a-fA-F]{64}$/.test(rawKey)) {
  console.error(`${KEY_ENV} is missing or not a 64-hex-character key in .env`);
  process.exit(1);
}
const FLOOR_WEI = 10_000_000_000_000_000n; // keep at least 0.01 PHRS
const OUT_DIR = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'proof';
const account = privateKeyToAccount(rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`);
const client = makeClient(RPC);

const faucetAbi = parseAbi([
  'function allowanceOf(address user) view returns (uint256 remainingWei, uint256 periodId)',
  'function currentPeriod() view returns (uint256)',
]);
const VALID_DATA = toFunctionSelector('currentPeriod()'); // harmless read-only call, 0 value
const MAX_FEE = ONE_GWEI;              // base fee is 1 gwei; faucet vault cap is 20 gwei
const REJECT_GAS_LIMIT = 100_000n;     // reserves 0.0001 PHRS, more than step 1 leaves
const LEAVE_WEI = 50_000n * ONE_GWEI;  // step 1 leaves 0.00005 PHRS of allowance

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

async function step(label, gasLimit, expectApproved, { stopIfMismatch = false } = {}) {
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
  if (preview.willing !== expectApproved) {
    console.log('WARNING: preview does not match what this step expects');
    if (BROADCAST && stopIfMismatch) { console.log('STOP: not sending this step.'); return { ...result, sent: false, stopped: 'preview mismatch' }; }
  }
  if (!BROADCAST) return { ...result, sent: false };
  const worst = expectApproved ? 0n : gasLimit * MAX_FEE;
  const bal = await client.getBalance({ address: account.address });
  if (bal - worst < FLOOR_WEI) { console.log(`STOP: worst case ${fmt(worst)} would leave less than 0.01 PHRS.`); return { ...result, sent: false, stopped: 'floor' }; }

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

/** proof/WARMUP.md from a saved warmup.json (who paid each fee, from receipts and balances). */
function renderMarkdown(r) {
  const p = (w) => fmt(BigInt(w));
  const row = (name, st) => st?.hash
    ? `| ${name} | [${st.hash.slice(0, 10)}…](${txUrl(st.hash)}) | ${st.receipt.block} | ${st.gasLimit} | ${st.receipt.status} | ${st.receipt.gasUsed} | ${p(st.receipt.fee)} | ${p(st.sender.delta)} | ${p(st.faucetVault.delta)} | ${p(st.faucetAllowance.delta)} | **${st.paidBy}** |`
    : `| ${name} | not sent | | | | | | | | | |`;
  return `# Official warmup (rules §3, Step 1)

Sent by account **${r.role}** \`${r.wallet}\` through the permissionless **FaucetSponsor** \`${r.faucetSponsor}\`, on ${r.generatedAt.slice(0, 10)}.
The wallet was already activated (\`isExist = ${r.before.exists}\`). Both transactions call \`FaucetSponsor.currentPeriod()\` (read-only, value 0) at 1 gwei.

FaucetSponsor reserves \`gasLimit × maxFeePerGas\` from the sender's daily allowance (${p(r.before.faucetAllowance)}). Step 1 uses a large gas
limit, so it reserves almost all of it while the vault pays only the gas used. Step 2 then asks for more than is left and is refused.

| Step | Tx | Block | Gas limit | Status | Gas used | Fee | Sender balance change | Faucet vault change | Allowance change | Paid by |
|---|---|---|---|---|---|---|---|---|---|---|
${row('1. valid sponsored tx', r.valid)}
${row('2. intentionally refused', r.rejected)}

- **Valid:** the sender's balance didn't change, and the FaucetSponsor vault dropped by exactly the fee (the only sponsored tx naming it in that block). The allowance dropped by the full reservation, not the fee.
- **Refused:** included with status 0. The sender paid the gas used, and the vault and allowance didn't change. This is expected protocol behaviour (rules §2), not a discrepancy.

Sender balance: ${p(r.before.balance)} before, ${p(r.after.balance)} after. Re-check: \`npm run verify-proof\`.
`;
}

if (argv.includes('--render')) {
  const dir = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'proof';
  const saved = JSON.parse(readFileSync(`${dir}/warmup.json`, 'utf8'));
  writeFileSync(`${dir}/WARMUP.md`, renderMarkdown(saved));
  console.log(`Wrote ${dir}/WARMUP.md from ${dir}/warmup.json (nothing sent).`);
  process.exit(0);
}

const before = await snapshot();
console.log(`Wallet ${account.address}`);
console.log(`activated (exists on chain): ${before.exists}   balance ${fmt(before.balance)}   nonce ${before.nonce}`);
console.log(`FaucetSponsor allowance left today: ${fmt(before.faucetAllowance)}   vault ${fmt(before.faucetVaultLocked)} (cap ${formatGwei(before.faucetVaultCap)} gwei)`);
if (!before.exists) {
  console.log('\nNot activated: this wallet has never held PHRS. Get PHRS from the Atlantic faucet first, then rerun.');
  process.exit(1);
}
const VALID_GAS_LIMIT = (before.faucetAllowance - LEAVE_WEI) / MAX_FEE;
if (VALID_GAS_LIMIT < 100_000n || VALID_GAS_LIMIT > 20_000_000n) {
  console.log(`\nFaucet allowance left today is ${fmt(before.faucetAllowance)}: not enough for this warmup. Try again after the daily reset (UTC).`);
  process.exit(1);
}
console.log(`Plan: step 1 gas limit ${VALID_GAS_LIMIT} reserves ${fmt(VALID_GAS_LIMIT * MAX_FEE)} and leaves ${fmt(LEAVE_WEI)};`);
console.log(`      step 2 asks for ${fmt(REJECT_GAS_LIMIT * MAX_FEE)}, so it is refused. Worst case for the sender: ${fmt(REJECT_GAS_LIMIT * MAX_FEE)}.`);
if (!BROADCAST) console.log('\nDRY RUN: previews only. Add --broadcast to send. (Step 2 previews APPROVE in a dry run because step 1 has not used the allowance yet.)');

const valid = await step('Step 1/2: valid sponsored tx (FaucetSponsor.currentPeriod())', VALID_GAS_LIMIT, true, { stopIfMismatch: true });
const rejected = valid.sent && valid.receipt?.status === 'success' || !BROADCAST
  ? await step('Step 2/2: intentionally rejected (asks for more than the allowance left)', REJECT_GAS_LIMIT, false, { stopIfMismatch: true })
  : { skipped: 'step 1 did not succeed' };
const after = await snapshot();

const report = { generatedAt: new Date().toISOString(), rpc: RPC, role: ROLE, wallet: account.address, faucetSponsor: FAUCET_SPONSOR, broadcast: BROADCAST, before, valid, rejected, after };
mkdirSync(OUT_DIR, { recursive: true });
const file = `${OUT_DIR}/${BROADCAST ? 'warmup.json' : 'warmup-dryrun.json'}`;
writeFileSync(file, JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
console.log(`\nWrote ${file}`);
if (BROADCAST) {
  writeFileSync(`${OUT_DIR}/WARMUP.md`, renderMarkdown(JSON.parse(readFileSync(file, 'utf8'))));
  console.log(`Wrote ${OUT_DIR}/WARMUP.md`);
}
