// Shared pieces for the on-chain proof: accounts from .env, contract ABIs, sending and measuring.
// Never prints or saves private keys: only addresses leave this module.
import { existsSync, readFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import {
  encodeAbiParameters, formatEther, keccak256, numberToHex, parseAbi, toBytes,
} from 'viem';
import { CHAIN_ID, DEFAULT_RPC, EXPLORER, SPONSOR_REGISTRY, makeClient, rpcRaw, waitReceipt } from './tx53.mjs';

export const USDC = '0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B';
export const CHALLENGE_SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
export const REFERENCE_APP = '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983';
export const ONE_GWEI = 1_000_000_000n;
export const FLOOR_WEI = 10_000_000_000_000_000n; // 0.01 PHRS kept in every account

export const challengeAbi = parseAbi([
  'struct Call { address to; uint256 value; bytes data; }',
  'struct PaymentContext { uint256 chainId; address sender; uint64 nonce; uint64 gasLimit; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; Call[] calls; bytes payerData; }',
  'function checkPayment(PaymentContext ctx) view returns (uint8 decision, uint256 reserveWei, uint256 remainingWei)',
  'function remainingBudgetWei(address) view returns (uint256)',
  'function granted(address) view returns (bool)',
  'function paused() view returns (bool)',
  'function maxGasLimitPerTx() view returns (uint64)',
  'function vaultStatus() view returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)',
  'event QuotaReserved(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 remainingWei)',
]);
export const CHALLENGE_DECISIONS = [
  'Approved', 'Paused', 'WrongChain', 'SenderMismatch', 'NotSingleCall', 'WrongTarget',
  'NonZeroValue', 'WrongSelector', 'GasLimitTooHigh', 'InsufficientBudget',
];
export const referenceAppAbi = parseAbi(['function run(uint256 input) returns (uint256)', 'function ping() returns (bool)']);
export const registryAbi = parseAbi([
  'function lockedBalanceOf(address) view returns (uint256)',
  'function maxGasPriceOf(address) view returns (uint256)',
  'function withdrawalOf(address) view returns (uint256 amount, uint256 readyBlock)',
]);
export const usdcAbi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)']);

/** PharoShopSponsor ABI and bytecode from `forge build` output. */
export function loadSponsorArtifact() {
  const file = new URL('../../contracts/out/PharoShopSponsor.sol/PharoShopSponsor.json', import.meta.url);
  if (!existsSync(file)) throw new Error('Contract not built. Run: npm run build:contracts');
  const j = JSON.parse(readFileSync(file, 'utf8'));
  const errors = {};
  for (const item of j.abi) {
    if (item.type !== 'error') continue;
    const sig = `${item.name}(${item.inputs.map((i) => i.type).join(',')})`;
    errors[keccak256(toBytes(sig)).slice(0, 10)] = item.name;
  }
  return { abi: j.abi, bytecode: j.bytecode.object, errorNames: errors };
}

/** Read the four keys from .env. Returns viem accounts; the keys stay inside them. */
export function loadAccounts() {
  const read = (name) => {
    const raw = (process.env[name] || '').trim();
    if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) throw new Error(`${name} is missing or not a 64-hex-character key in .env`);
    return privateKeyToAccount(raw.startsWith('0x') ? raw : `0x${raw}`);
  };
  return { owner: read('OWNER_PRIVATE_KEY'), A: read('ACCOUNT_A_PRIVATE_KEY'), B: read('ACCOUNT_B_PRIVATE_KEY'), C: read('ACCOUNT_C_PRIVATE_KEY') };
}

export const rpcUrl = (override) => override || process.env.RPC_URL || DEFAULT_RPC;
export { CHAIN_ID, EXPLORER, SPONSOR_REGISTRY, makeClient, rpcRaw };

export const phrs = (wei) => `${formatEther(wei)} PHRS`;
export const txUrl = (h) => `${EXPLORER}/tx/${h}`;
export const addrUrl = (a) => `${EXPLORER}/address/${a}`;
export const toJson = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

/** A PharoShop pass: EIP-712 Pass(shopId, customer, validUntil) signed by the shop signer. */
export async function signPass(signer, sponsor, shopId, customer, validUntil) {
  const signature = await signer.signTypedData({
    domain: { name: 'PharoShop', version: '1', chainId: Number(CHAIN_ID), verifyingContract: sponsor },
    types: { Pass: [{ name: 'shopId', type: 'uint256' }, { name: 'customer', type: 'address' }, { name: 'validUntil', type: 'uint64' }] },
    primaryType: 'Pass',
    message: { shopId, customer, validUntil },
  });
  return encodeAbiParameters([{ type: 'uint256' }, { type: 'uint64' }, { type: 'bytes' }], [shopId, validUntil, signature]);
}

/** Sign and broadcast a normal EIP-1559 transaction at 1 gwei, priority 0. */
export async function sendNormal(rpc, account, { to, data, value = 0n, gas, nonce }) {
  const raw = await account.signTransaction({
    type: 'eip1559', chainId: Number(CHAIN_ID), nonce, to, data, value, gas,
    maxFeePerGas: ONE_GWEI, maxPriorityFeePerGas: 0n,
  });
  const r = await rpcRaw(rpc, 'eth_sendRawTransaction', [raw]);
  if (r.error) return { error: r.error.message };
  return { hash: r.result };
}

/** eth_estimateGas for a normal transaction; returns bigint or throws with the node's message. */
export async function estimateGas(rpc, { from, to, data, value = 0n }) {
  const call = { from, data, value: numberToHex(value), gasPrice: numberToHex(ONE_GWEI) };
  if (to) call.to = to;
  const r = await rpcRaw(rpc, 'eth_estimateGas', [call]);
  if (r.error) throw new Error(`estimateGas failed: ${r.error.message}`);
  return BigInt(r.result);
}

export { waitReceipt };

/** Every 0x53 in block `n` that names `payer`, with its receipt fee (the settlement record). */
export async function sponsoredInBlock(rpc, client, n, payer) {
  const b = await rpcRaw(rpc, 'eth_getBlockByNumber', [numberToHex(n), true]);
  const all = b.result?.transactions ?? [];
  const named = all.filter((t) => t.type === '0x53' && (t.payer ?? '').toLowerCase() === payer.toLowerCase());
  const items = [];
  for (const t of named) {
    const rc = await client.getTransactionReceipt({ hash: t.hash });
    items.push({ hash: t.hash, from: t.from, status: rc.status, gasUsed: rc.gasUsed, fee: rc.gasUsed * rc.effectiveGasPrice });
  }
  return { txsInBlock: all.length, payerFieldSeen: all.some((t) => t.type === '0x53' && 'payer' in t), items };
}
