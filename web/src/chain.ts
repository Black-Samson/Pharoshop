// Everything the pages read from Pharos Atlantic. Read-only: no keys, nothing is ever sent.
import {
  createPublicClient, defineChain, encodeFunctionData, http, keccak256, parseAbi,
  toBytes, type Address, type Hex,
} from 'viem';
import passesFile from './data/passes.json';

export const RPC = 'https://atlantic.dplabs-internal.com';
export const EXPLORER = 'https://atlantic.pharosscan.xyz';
export const SPONSOR = passesFile.sponsor as Address;
export const REGISTRY: Address = '0x6971878D08a820dCd2ac83a879752788aDE4F6C5';
export const USDC: Address = '0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B';
export const ONE_GWEI = 1_000_000_000n;
export const PRICE_USDC = 10_000_000n; // 10 USDC (6 decimals)
const CTX_GAS = 200_000n;

export const atlantic = defineChain({
  id: 688689,
  name: 'Pharos Atlantic',
  nativeCurrency: { name: 'PHRS', symbol: 'PHRS', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
  blockExplorers: { default: { name: 'Pharosscan', url: EXPLORER } },
});

export const client = createPublicClient({ chain: atlantic, transport: http(RPC, { timeout: 30_000, retryCount: 3 }) });

export const sponsorAbi = parseAbi([
  'struct Call { address to; uint256 value; bytes data; }',
  'struct PaymentContext { uint256 chainId; address sender; uint64 nonce; uint64 gasLimit; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; Call[] calls; bytes payerData; }',
  'struct Shop { address owner; uint32 perCustomerDailyLimit; bool paused; address payout; address signer; uint128 dailyGasBudget; string name; }',
  'function getShop(uint256 shopId) view returns (Shop)',
  'function shopCount() view returns (uint256)',
  'function shopBudget(uint256 shopId) view returns (uint256 daily, uint256 spentToday, uint256 remaining)',
  'function customerStatus(uint256 shopId, address customer) view returns (bool activated, bool revoked, uint256 usedToday, uint256 remainingToday)',
  'function checkPayment(PaymentContext ctx) view returns (bool ok, bytes4 reason, uint256 shopId, uint256 reservedWei)',
  'function gasLimitCap() view returns (uint64)',
  'function maxFeeCap() view returns (uint256)',
  'function activate(uint256 shopId, uint256 allowance, uint256 permitDeadline, uint8 v, bytes32 r, bytes32 s)',
  'function pay(uint256 shopId, uint256 amount, bytes32 orderId)',
  'function setShopPaused(uint256 shopId, bool paused)',
  'event Sponsored(uint256 indexed shopId, address indexed customer, uint64 nonce, uint256 reservedWei)',
  'event Activated(uint256 indexed shopId, address indexed customer)',
  'event Paid(uint256 indexed shopId, address indexed customer, uint256 amount, bytes32 indexed orderId)',
]);
const registryAbi = parseAbi([
  'function lockedBalanceOf(address) view returns (uint256)',
  'function maxGasPriceOf(address) view returns (uint256)',
  'function withdrawalOf(address) view returns (uint256 amount, uint256 readyBlock)',
]);
const usdcAbi = parseAbi(['function transfer(address,uint256) returns (bool)']);

// ------------------------------------------------------------------------------------------------
// Refusal reasons: the contract's custom errors, in plain words (docs/DESIGN.md copy rules)
// ------------------------------------------------------------------------------------------------
const ERRORS = [
  'NotSender', 'WrongChain', 'NotSingleCall', 'TargetNotAllowed', 'ValueNotAllowed', 'SelectorNotAllowed',
  'MalformedCall', 'AlreadyActivated', 'NotActivated', 'UnknownShop', 'ShopPaused', 'BadVoucher',
  'VoucherExpired', 'CustomerRevoked', 'GasLimitTooHigh', 'FeeTooHigh', 'DailyLimitReached', 'ShopBudgetExhausted',
] as const;
export type Refusal = (typeof ERRORS)[number];
const BY_SELECTOR = Object.fromEntries(ERRORS.map((e) => [keccak256(toBytes(`${e}()`)).slice(0, 10), e])) as Record<string, Refusal>;

export function refusalMessage(reason: Refusal, shopName: string, limit?: number): string {
  switch (reason) {
    case 'NotSender': return 'This request was made for a different wallet. Start again from your own wallet.';
    case 'WrongChain': return 'This request is for another network. Switch your wallet to Pharos Atlantic.';
    case 'NotSingleCall': return 'The shop only pays gas for one action at a time. Send the payment on its own.';
    case 'TargetNotAllowed': return `${shopName} only pays gas for payments to the shop, not for other contracts.`;
    case 'ValueNotAllowed': return 'This request tried to send PHRS along with it. Payments here are in USDC only.';
    case 'SelectorNotAllowed': return `${shopName} only pays gas for activating and paying, nothing else.`;
    case 'MalformedCall': return 'This payment request is damaged. Scan the QR code again.';
    case 'AlreadyActivated': return `You're already activated with ${shopName}. You can pay now.`;
    case 'NotActivated': return `Activate with ${shopName} first. You only do it once, and the shop pays the gas.`;
    case 'UnknownShop': return 'This shop doesn\'t exist. Check the QR code at the counter.';
    case 'ShopPaused': return `${shopName} has paused gas-free payments. Ask at the counter.`;
    case 'BadVoucher': return `Your shop pass doesn't match this wallet. Ask ${shopName} for a pass of your own.`;
    case 'VoucherExpired': return `Your shop pass has expired. Ask ${shopName} for a new one.`;
    case 'CustomerRevoked': return `${shopName} has turned off gas-free payments for this wallet. Ask at the counter.`;
    case 'GasLimitTooHigh': return 'This request asks for more gas than the shop allows. Try again; if it keeps happening, tell the shop.';
    case 'FeeTooHigh': return 'This request offers a higher gas price than the shop allows. Try again at the normal price.';
    case 'DailyLimitReached': return `You've used today's ${limit ?? ''} free payments at this shop. Try again tomorrow.`.replace('  ', ' ');
    case 'ShopBudgetExhausted': return 'This shop\'s gas budget is used up for today. Ask the shop to top it up.';
  }
}

// ------------------------------------------------------------------------------------------------
// Reads
// ------------------------------------------------------------------------------------------------
export type ShopInfo = {
  id: bigint; name: string; paused: boolean; payout: Address; limit: number;
  daily: bigint; spentToday: bigint; remaining: bigint;
};

export async function readShop(id: bigint): Promise<ShopInfo | null> {
  const s = await client.readContract({ address: SPONSOR, abi: sponsorAbi, functionName: 'getShop', args: [id] });
  if (s.owner === '0x0000000000000000000000000000000000000000') return null;
  const [daily, spentToday, remaining] = await client.readContract({ address: SPONSOR, abi: sponsorAbi, functionName: 'shopBudget', args: [id] });
  return { id, name: s.name, paused: s.paused, payout: s.payout, limit: Number(s.perCustomerDailyLimit), daily, spentToday, remaining };
}

export async function readCustomer(shopId: bigint, customer: Address) {
  const [activated, revoked, usedToday, remainingToday] = await client.readContract({
    address: SPONSOR, abi: sponsorAbi, functionName: 'customerStatus', args: [shopId, customer],
  });
  return { activated, revoked, usedToday: Number(usedToday), remainingToday: Number(remainingToday) };
}

/** Pharos-only: does the account exist on chain? A never-seen address is refused (errcode 80004). */
export async function accountExists(address: Address): Promise<boolean> {
  const res = await fetch(RPC, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getProof', params: [address, [], 'latest'] }),
  });
  const j = await res.json();
  return Boolean(j.result?.isExist);
}

/** The sponsor's gas vault, and the water level the network requires before it routes any 0x53. */
export async function readVault() {
  const [locked, cap, withdrawal] = await Promise.all([
    client.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'lockedBalanceOf', args: [SPONSOR] }),
    client.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'maxGasPriceOf', args: [SPONSOR] }),
    client.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'withdrawalOf', args: [SPONSOR] }),
  ]);
  const effectiveCap = cap === 0n ? ONE_GWEI : cap; // not set yet: we plan 1 gwei
  const waterLevel = 1000n * 20_000_000n * effectiveCap;
  return { locked, cap, waterLevel, pendingExit: withdrawal[0], ready: locked >= waterLevel && withdrawal[0] === 0n };
}

// ------------------------------------------------------------------------------------------------
// Passes and payment contexts
// ------------------------------------------------------------------------------------------------
type PassEntry = { shopId: string; customer: string; role: string; payerData: string };
const PASSES = passesFile.passes as Record<string, PassEntry>;
export const PASS_VALID_UNTIL = new Date(Number(passesFile.validUntil) * 1000);

export function passFor(shopId: bigint, customer: Address): Hex | null {
  return (PASSES[`${shopId}:${customer.toLowerCase()}`]?.payerData as Hex) ?? null;
}

export type Action = 'activate' | 'pay';

export function callData(action: Action, shopId: bigint): Hex {
  return action === 'activate'
    ? encodeFunctionData({ abi: sponsorAbi, functionName: 'activate', args: [shopId, PRICE_USDC * 10n, 0n, 0, `0x${'0'.repeat(64)}`, `0x${'0'.repeat(64)}`] })
    : encodeFunctionData({ abi: sponsorAbi, functionName: 'pay', args: [shopId, PRICE_USDC, keccak256(toBytes(`order-${Date.now()}`))] });
}

export type Ctx = {
  chainId: bigint; sender: Address; nonce: bigint; gasLimit: bigint; maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint; calls: { to: Address; value: bigint; data: Hex }[]; payerData: Hex;
};

export function buildCtx(sender: Address, action: Action, shopId: bigint, payerData: Hex | null, over: Partial<Ctx> = {}): Ctx {
  return {
    chainId: 688689n, sender, nonce: 0n, gasLimit: CTX_GAS, maxFeePerGas: ONE_GWEI, maxPriorityFeePerGas: 0n,
    calls: [{ to: SPONSOR, value: 0n, data: callData(action, shopId) }],
    payerData: payerData ?? '0x', ...over,
  };
}

export const usdcTransferCall = (to: Address) => ({
  to: USDC, value: 0n, data: encodeFunctionData({ abi: usdcAbi, functionName: 'transfer', args: [to, PRICE_USDC] }),
});

/** The live contract's own decision, asked from the customer's address (eth_call, free). */
export async function check(ctx: Ctx): Promise<{ ok: boolean; reason: Refusal | null; reservedWei: bigint }> {
  const [ok, reason, , reservedWei] = await client.readContract({
    address: SPONSOR, abi: sponsorAbi, functionName: 'checkPayment', args: [ctx], account: ctx.sender,
  });
  return { ok, reason: ok ? null : (BY_SELECTOR[reason] ?? null), reservedWei };
}

export const txUrl = (h: string) => `${EXPLORER}/tx/${h}`;
export const addrUrl = (a: string) => `${EXPLORER}/address/${a}`;
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// ------------------------------------------------------------------------------------------------
// "Who paid?": read a transaction's receipt and the sender's balance at block N−1 and N.
// Raw JSON-RPC, because viem's formatters don't know type 0x53.
// ------------------------------------------------------------------------------------------------
const KNOWN: Record<string, string> = {
  [SPONSOR.toLowerCase()]: 'PharoShopSponsor',
  '0xfa219f1493d5ee63cebc266327e40f0a299d431b': 'ChallengeSponsor',
  '0x0873e89858d3b08da1b7bd63a8846a12ffdb1356': 'FaucetSponsor',
  '0x78e4f60a08118f57b63f063bac296cc38a4ada66': 'TargetedSponsor',
};
export const knownName = (a: string) => KNOWN[a.toLowerCase()] ?? null;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result as T;
}

export type WhoPaid = {
  hash: string; block: bigint; type: string; sponsored: boolean; status: 'success' | 'reverted';
  sender: Address; payer: Address; gasUsed: bigint; price: bigint; fee: bigint; value: bigint;
  senderDelta: bigint; paidBy: 'sponsor' | 'sender' | 'unclear';
};

export async function whoPaid(hash: string): Promise<WhoPaid | null> {
  const tx = await rpc<Record<string, string> | null>('eth_getTransactionByHash', [hash]);
  if (!tx) return null;
  const rc = await rpc<Record<string, string> | null>('eth_getTransactionReceipt', [hash]);
  if (!rc) return null;
  const block = BigInt(rc.blockNumber);
  const sender = tx.from as Address;
  const [before, after] = await Promise.all([
    rpc<string>('eth_getBalance', [sender, `0x${(block - 1n).toString(16)}`]),
    rpc<string>('eth_getBalance', [sender, rc.blockNumber]),
  ]);
  const gasUsed = BigInt(rc.gasUsed);
  const price = BigInt(rc.effectiveGasPrice ?? tx.gasPrice ?? 0);
  const fee = gasUsed * price;
  const value = BigInt(tx.value ?? 0);
  const status = BigInt(rc.status) === 1n ? 'success' : 'reverted';
  const senderDelta = BigInt(after) - BigInt(before);
  const sponsored = tx.type === '0x53';
  const payer = (sponsored && tx.payer ? tx.payer : sender) as Address;
  const sentValue = status === 'success' ? value : 0n;
  let paidBy: WhoPaid['paidBy'] = 'unclear';
  if (sponsored && senderDelta === -sentValue) paidBy = 'sponsor';
  else if (senderDelta === -(fee + sentValue)) paidBy = 'sender';
  return { hash, block, type: tx.type, sponsored, status, sender, payer, gasUsed, price, fee, value, senderDelta, paidBy };
}
