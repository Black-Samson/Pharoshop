// Exact-edge checks on a deployed PharoShopSponsor: free checkPayment calls (eth_call), nothing sent.
//   gas limit  300,000 (= cap)  → approved      300,001 (cap + 1)  → GasLimitTooHigh
//   max fee    1 gwei  (= cap)  → approved      2 gwei             → FeeTooHigh
// The request is customer A's own activate/pay at Shop A with A's pass, as in the proof.
import { existsSync, readFileSync } from 'node:fs';
import { encodeFunctionData, keccak256, parseAbi, toBytes, toFunctionSelector } from 'viem';
import { CHAIN_ID, ONE_GWEI } from './tx53.mjs';

const ERRORS = [
  'NotSender', 'WrongChain', 'NotSingleCall', 'TargetNotAllowed', 'ValueNotAllowed', 'SelectorNotAllowed',
  'MalformedCall', 'AlreadyActivated', 'NotActivated', 'UnknownShop', 'ShopPaused', 'BadVoucher',
  'VoucherExpired', 'CustomerRevoked', 'GasLimitTooHigh', 'FeeTooHigh', 'DailyLimitReached', 'ShopBudgetExhausted',
];
const BY_SELECTOR = Object.fromEntries(ERRORS.map((e) => [toFunctionSelector(`${e}()`), e]));

const abi = parseAbi([
  'struct Call { address to; uint256 value; bytes data; }',
  'struct PaymentContext { uint256 chainId; address sender; uint64 nonce; uint64 gasLimit; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; Call[] calls; bytes payerData; }',
  'function checkPayment(PaymentContext ctx) view returns (bool ok, bytes4 reason, uint256 shopId, uint256 reservedWei)',
  'function customerStatus(uint256 shopId, address customer) view returns (bool activated, bool revoked, uint256 usedToday, uint256 remainingToday)',
  'function gasLimitCap() view returns (uint64)',
  'function maxFeeCap() view returns (uint256)',
  'function activate(uint256 shopId, uint256 allowance, uint256 permitDeadline, uint8 v, bytes32 r, bytes32 s)',
  'function pay(uint256 shopId, uint256 amount, bytes32 orderId)',
]);

/**
 * A pass for `customer` at `shopId`: signed fresh with `signer` when given (your own deployment),
 * otherwise the published demo pass in web/src/data/passes.json (our deployment, keyless).
 */
export async function passFor({ sponsor, shopId, customer, signer, signPass }) {
  if (signer && signPass) {
    const validUntil = BigInt(Math.floor(Date.now() / 1000) + 3600);
    return signPass(signer, sponsor, shopId, customer, validUntil);
  }
  const file = 'web/src/data/passes.json';
  if (!existsSync(file)) return null;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.sponsor.toLowerCase() !== sponsor.toLowerCase()) return null;
  return data.passes[`${shopId}:${customer.toLowerCase()}`]?.payerData ?? null;
}

export async function runEdges(client, { sponsor, shopId, customer, payerData }) {
  const [gasCap, feeCap, status] = await Promise.all([
    client.readContract({ address: sponsor, abi, functionName: 'gasLimitCap' }),
    client.readContract({ address: sponsor, abi, functionName: 'maxFeeCap' }),
    client.readContract({ address: sponsor, abi, functionName: 'customerStatus', args: [shopId, customer] }),
  ]);
  const zero = `0x${'0'.repeat(64)}`;
  const data = status[0]
    ? encodeFunctionData({ abi, functionName: 'pay', args: [shopId, 1_000_000n, keccak256(toBytes('edge-check'))] })
    : encodeFunctionData({ abi, functionName: 'activate', args: [shopId, 10_000_000n, 0n, 0, zero, zero] });
  const ctx = (gasLimit, maxFeePerGas) => ({
    chainId: CHAIN_ID, sender: customer, nonce: 0n, gasLimit, maxFeePerGas, maxPriorityFeePerGas: 0n,
    calls: [{ to: sponsor, value: 0n, data }], payerData,
  });
  const cases = [
    { name: `gas limit ${gasCap} (= cap)`, ctx: ctx(gasCap, feeCap), expect: 'approved' },
    { name: `gas limit ${gasCap + 1n} (cap + 1)`, ctx: ctx(gasCap + 1n, feeCap), expect: 'GasLimitTooHigh' },
    { name: `max fee ${feeCap / ONE_GWEI} gwei (= cap)`, ctx: ctx(200_000n, feeCap), expect: 'approved' },
    { name: `max fee ${(feeCap + ONE_GWEI) / ONE_GWEI} gwei (cap + 1 gwei)`, ctx: ctx(200_000n, feeCap + ONE_GWEI), expect: 'FeeTooHigh' },
  ];
  const block = await client.getBlockNumber();
  const results = [];
  for (const c of cases) {
    const [ok, reason, , reservedWei] = await client.readContract({
      address: sponsor, abi, functionName: 'checkPayment', args: [c.ctx], account: customer, blockNumber: block,
    });
    const got = ok ? 'approved' : (BY_SELECTOR[reason] ?? reason);
    results.push({ name: c.name, gasLimit: c.ctx.gasLimit, maxFeePerGas: c.ctx.maxFeePerGas, expect: c.expect, got, reservedWei, pass: got === c.expect });
  }
  return { block, sponsor, shopId, customer, action: status[0] ? 'pay' : 'activate', gasLimitCap: gasCap, maxFeeCap: feeCap, results };
}
