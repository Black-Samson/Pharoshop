// Minimal Pharos sponsored-transaction (type 0x53) helpers.
// Spec: PharosNetwork/pharos-proposal, proposals/sponsored_transaction.md
// viem/ethers cannot send 0x53, so we RLP-encode it ourselves.
import {
  createPublicClient, http, toRlp, keccak256, concat, numberToHex, parseSignature,
  getAddress, parseAbi, encodeFunctionData, decodeFunctionResult,
} from 'viem';

export const CHAIN_ID = 688689n;
export const DEFAULT_RPC = 'https://atlantic.dplabs-internal.com';
export const EXPLORER = 'https://atlantic.pharosscan.xyz';
export const SPONSOR_REGISTRY = '0x6971878D08a820dCd2ac83a879752788aDE4F6C5';
export const FAUCET_SPONSOR = '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356';
export const ONE_GWEI = 1_000_000_000n;

export const registryAbi = parseAbi([
  'function lockedBalanceOf(address) view returns (uint256)',
  'function maxGasPriceOf(address) view returns (uint256)',
  'function withdrawalOf(address) view returns (uint256 amount, uint256 readyBlock)',
]);

export const willPayAbi = parseAbi([
  'struct Call { address to; uint256 value; bytes data; }',
  'struct PaymentContext { uint256 chainId; address sender; uint64 nonce; uint64 gasLimit; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; Call[] calls; bytes payerData; }',
  'function willPay(PaymentContext ctx) returns (bool)',
]);

// Minimal RLP integer: 0 is the empty string; no leading zero bytes.
const u = (v) => (BigInt(v) === 0n ? '0x' : numberToHex(BigInt(v)));
const addr = (a) => (a ? getAddress(a).toLowerCase() : '0x');

export const txUrl = (h) => `${EXPLORER}/tx/${h}`;

export function makeClient(rpcUrl = DEFAULT_RPC) {
  // The public Atlantic RPC sometimes takes ~20 s on a cold first request; viem's default is 10 s.
  return createPublicClient({ transport: http(rpcUrl, { timeout: 45_000, retryCount: 5, retryDelay: 2_000 }) });
}

/** The 11 unsigned fields, in spec order. */
function unsignedFields(tx) {
  return [
    u(tx.chainId), u(tx.nonce), u(tx.maxPriorityFeePerGas), u(tx.maxFeePerGas), u(tx.gasLimit),
    addr(tx.to), u(tx.value ?? 0n), tx.data ?? '0x', [], addr(tx.payer), tx.payerData ?? '0x',
  ];
}

/** Sign a 0x53 for a contract payer. Returns { raw, hash }. The key never leaves `account`. */
export async function signSponsored(account, tx) {
  const fields = unsignedFields(tx);
  const digest = keccak256(concat(['0x53', toRlp(fields)]));
  const sig = parseSignature(await account.sign({ hash: digest }));
  const raw = concat(['0x53', toRlp([...fields, u(sig.yParity), u(BigInt(sig.r)), u(BigInt(sig.s))])]);
  return { raw, hash: keccak256(raw) };
}

/** Raw JSON-RPC call that returns { result } or { error } without throwing. */
/** Network failures (no answer at all) are retried up to 5 times; node errors are returned as is. */
export async function rpcRaw(rpcUrl, method, params) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(45_000),
      });
      return await res.json();
    } catch (err) {
      if (attempt >= 5) throw err;
      await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
}

/** Does the account exist in Pharos state? (Pharos-specific eth_getProof field.) */
export async function isExist(rpcUrl, address) {
  const r = await rpcRaw(rpcUrl, 'eth_getProof', [address, [], 'latest']);
  return Boolean(r.result?.isExist);
}

/**
 * Preview a contract payer's decision with eth_call, from the real sender.
 * gasPrice = maxFeePerGas, because Atlantic's eth_call uses base fee 0 otherwise.
 */
export async function previewWillPay(rpcUrl, { sender, payer, tx }) {
  const data = encodeFunctionData({
    abi: willPayAbi, functionName: 'willPay',
    args: [{
      chainId: tx.chainId, sender, nonce: BigInt(tx.nonce), gasLimit: tx.gasLimit,
      maxFeePerGas: tx.maxFeePerGas, maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
      calls: [{ to: tx.to, value: tx.value ?? 0n, data: tx.data ?? '0x' }],
      payerData: tx.payerData ?? '0x',
    }],
  });
  const r = await rpcRaw(rpcUrl, 'eth_call', [
    { from: sender, to: payer, data, gas: numberToHex(5_000_000n), gasPrice: numberToHex(tx.maxFeePerGas) },
    'latest',
  ]);
  if (r.error) return { willing: false, reason: r.error.message };
  const willing = decodeFunctionResult({ abi: willPayAbi, functionName: 'willPay', data: r.result });
  return { willing, reason: willing ? 'approved' : 'returned false' };
}

export async function waitReceipt(client, hash, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await client.getTransactionReceipt({ hash });
      if (r) return r;
    } catch { /* not yet mined */ }
    await new Promise((res) => setTimeout(res, 1500));
  }
  return null;
}
