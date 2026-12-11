// Initial account snapshot (rules: "initial account and quota snapshots").
// For each account key in .env: address, activated on chain (eth_getProof isExist),
// PHRS balance, nonce, test-USDC balance, and quotas: ChallengeSponsor budget, FaucetSponsor
// daily allowance, and (if deployed at that block) PharoShopSponsor shop budgets and customer
// counters. All at one block number.
//
// Run: npm run verify:snapshot                 (writes proof/snapshots/initial.json)
//      npm run verify:snapshot -- --out NAME   (writes proof/snapshots/NAME.json)
//      --path FILE    write to FILE instead      --block N   read at block N (historical)
//      --sponsor 0x…  PharoShopSponsor to read (default: the one in proof/proof.json)
//      add --force to overwrite an existing file
// Reads OWNER / ACCOUNT_A / ACCOUNT_B / ACCOUNT_C private keys (and optional RPC_URL)
// from .env. Only addresses are printed or saved, never keys. Empty keys are skipped.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { formatEther, formatUnits, parseAbi } from 'viem';
import { CHAIN_ID, DEFAULT_RPC, FAUCET_SPONSOR, makeClient, rpcRaw } from './lib/tx53.mjs';

const CHALLENGE_SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';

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
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const file = opt('--path') ?? `proof/snapshots/${outName}.json`;
const atBlock = opt('--block') ? BigInt(opt('--block')) : undefined;
const sponsorArg = opt('--sponsor') ?? (existsSync('proof/proof.json') ? JSON.parse(readFileSync('proof/proof.json', 'utf8')).sponsor?.address : undefined);
if (existsSync(file) && !force) {
  console.error(`${file} already exists. Add --force to overwrite it.`);
  process.exit(1);
}

const RPC = process.env.RPC_URL || DEFAULT_RPC;
const client = makeClient(RPC);
const usdcAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const quotaAbi = parseAbi([
  'function remainingBudgetWei(address) view returns (uint256)',
  'function allowanceOf(address user) view returns (uint256 remainingWei, uint256 periodId)',
  'function shopCount() view returns (uint256)',
  'function shopBudget(uint256 shopId) view returns (uint256 daily, uint256 spentToday, uint256 remaining)',
  'function customerStatus(uint256 shopId, address customer) view returns (bool activated, bool revoked, uint256 usedToday, uint256 remainingToday)',
]);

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
const block = await client.getBlock(atBlock === undefined ? {} : { blockNumber: atBlock }); // pin every read to one block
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
  const at = { blockNumber: block.number };
  const [challengeBudget, faucet] = await Promise.all([
    client.readContract({ address: CHALLENGE_SPONSOR, abi: quotaAbi, functionName: 'remainingBudgetWei', args: [a.address], ...at }),
    client.readContract({ address: FAUCET_SPONSOR, abi: quotaAbi, functionName: 'allowanceOf', args: [a.address], ...at }),
  ]);
  Object.assign(a, {
    activated: proof.result.isExist,
    phrsWei: balance.toString(), phrs: formatEther(balance),
    nonce,
    usdcUnits: usdc.toString(), usdc: formatUnits(usdc, 6),
    quotas: {
      challengeSponsorBudgetWei: challengeBudget.toString(), challengeSponsorBudget: formatEther(challengeBudget),
      faucetAllowanceWei: faucet[0].toString(), faucetAllowance: formatEther(faucet[0]), faucetPeriod: faucet[1].toString(),
    },
  });
}

// PharoShopSponsor quotas, if the contract exists at this block.
let pharoShop = { address: sponsorArg ?? null, deployedAtBlock: false };
if (sponsorArg) {
  const code = await client.getCode({ address: sponsorArg, blockNumber: block.number });
  if (code && code.length > 2) {
    const at = { blockNumber: block.number };
    const count = await client.readContract({ address: sponsorArg, abi: quotaAbi, functionName: 'shopCount', ...at });
    const shops = [];
    for (let id = 1n; id <= count; id++) {
      const [daily, spentToday, remaining] = await client.readContract({ address: sponsorArg, abi: quotaAbi, functionName: 'shopBudget', args: [id], ...at });
      const customers = {};
      for (const a of accounts) {
        const [activated, revoked, usedToday, remainingToday] = await client.readContract({ address: sponsorArg, abi: quotaAbi, functionName: 'customerStatus', args: [id, a.address], ...at });
        customers[a.role] = { activated, revoked, usedToday: Number(usedToday), remainingToday: Number(remainingToday) };
      }
      shops.push({ shopId: Number(id), dailyBudgetWei: daily.toString(), spentTodayWei: spentToday.toString(), remainingWei: remaining.toString(), customers });
    }
    pharoShop = { address: sponsorArg, deployedAtBlock: true, shops };
  }
}

const snapshot = {
  label: outName,
  takenAt: new Date(Number(block.timestamp) * 1000).toISOString(),
  chainId: Number(chainId),
  blockNumber: Number(block.number),
  blockHash: block.hash,
  usdcToken: USDC,
  notes: 'activated = eth_getProof(address).isExist at this block. Quotas: ChallengeSponsor.remainingBudgetWei, FaucetSponsor.allowanceOf (daily), PharoShopSponsor shop budgets and customer counters (only if deployed at this block). Addresses only; no keys.',
  quotaSources: { challengeSponsor: CHALLENGE_SPONSOR, faucetSponsor: FAUCET_SPONSOR, pharoShopSponsor: pharoShop },
  accounts,
  skipped,
};

console.log(`Block ${block.number} (${snapshot.takenAt})\n`);
console.table(accounts.map((a) => ({ role: a.role, address: a.address, activated: a.activated, PHRS: a.phrs, nonce: a.nonce, USDC: a.usdc, 'ChallengeSponsor budget': a.quotas.challengeSponsorBudget, 'Faucet allowance': a.quotas.faucetAllowance })));
console.log(pharoShop.deployedAtBlock ? `PharoShopSponsor ${pharoShop.address}: ${pharoShop.shops.length} shop(s) recorded` : `PharoShopSponsor ${pharoShop.address ?? '(none)'}: not deployed at this block`);
for (const s of skipped) console.log(`skipped ${s.envKey}: ${s.reason}`);

mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`\nWrote ${file}`);
