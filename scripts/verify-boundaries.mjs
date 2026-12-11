// Boundary verification for PharoShop on Pharos Atlantic. Plan and budget: docs/ONCHAIN_PLAN.md.
//
// Runs in stages so each can be checked before the next:
//   npm run verify -- --stage deploy      [--broadcast]   P1–P3   C deploys PharoShopSponsor, registers 2 shops
//   npm run verify -- --stage direct      [--broadcast]   P4–P10  direct willPay calls + free 12-rule preview table
//   npm run verify -- --stage boundaries  [--broadcast]   S1–S6   real 0x53 via ChallengeSponsor (A and C)
//   npm run verify -- --stage control     [--broadcast]   S7      Account B's clean control, last
//   npm run verify -- --stage report                      after-snapshot, quota reconciliation, fee attribution
//
// Without --broadcast a stage is a dry run: free reads, gas estimates and policy previews only.
// With --broadcast it sends, and stops at the first surprise. It saves after every step and can be
// rerun: steps already sent are read back from chain, never sent twice.
// Options: --rpc URL (default RPC_URL or public), --out DIR (default proof), --local (a plain local
// chain for rehearsal: skips Pharos-only reads and ChallengeSponsor).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeEventLog, encodeAbiParameters, encodeDeployData, encodeFunctionData, formatGwei } from 'viem';
import {
  CHAIN_ID, CHALLENGE_DECISIONS, CHALLENGE_SPONSOR, FLOOR_WEI, ONE_GWEI, REFERENCE_APP, SPONSOR_REGISTRY, USDC,
  addrUrl, challengeAbi, estimateGas, loadAccounts, loadSponsorArtifact, makeClient, phrs, referenceAppAbi,
  registryAbi, rpcRaw, rpcUrl, sendNormal, signPass, sponsoredInBlock, toJson, txUrl, usdcAbi, waitReceipt,
} from './lib/proof.mjs';
import { signSponsored } from './lib/tx53.mjs';

// ------------------------------------------------------------------------------------------------
// Arguments and setup
// ------------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const STAGE = opt('--stage');
const BROADCAST = argv.includes('--broadcast');
const LOCAL = argv.includes('--local');
const OUT = opt('--out') || 'proof';
const RPC = rpcUrl(opt('--rpc'));
const STAGES = ['deploy', 'direct', 'boundaries', 'control', 'report'];
if (!STAGES.includes(STAGE)) {
  console.error(`Usage: --stage ${STAGES.join('|')} [--broadcast]`);
  process.exit(1);
}

const client = makeClient(RPC);
const acct = loadAccounts();
const roles = { owner: acct.owner.address, A: acct.A.address, B: acct.B.address, C: acct.C.address };
const art = loadSponsorArtifact();
const FILE = `${OUT}/proof.json`;
mkdirSync(`${OUT}/snapshots`, { recursive: true });
const proof = existsSync(FILE)
  ? JSON.parse(readFileSync(FILE, 'utf8'))
  : { chainId: Number(CHAIN_ID), rpc: LOCAL ? 'local rehearsal chain' : RPC, accounts: roles, stages: {} };
const save = () => writeFileSync(FILE, `${toJson(proof)}\n`);
const sameAccounts = Object.entries(roles).every(([r, a]) => (proof.accounts?.[r] ?? '').toLowerCase() === a.toLowerCase());
if (!sameAccounts) {
  console.error(`${FILE} was made with other accounts. Use your own folder, for example: --out runs/my-run`);
  process.exit(1);
}

// Configuration of our deployment (docs/ONCHAIN_PLAN.md)
const GAS_LIMIT_CAP = 300_000n;
const CTX_GAS = 200_000n; // gas limit written into direct-call contexts
const SHOP_A = { name: 'Shop A - Lagos provisions', budget: 10_000_000_000_000_000n, limit: 5 }; // 0.01 PHRS/day
const SHOP_B = { name: 'Shop B - phone repairs', budget: CTX_GAS * ONE_GWEI, limit: 5 }; // exactly one request/day
const S_GAS = 100_000n; // gas limit of the 0x53 steps (S4 uses 300,001)

const log = (...a) => console.log(...a);
const fail = (msg) => { console.error(`\nSTOP: ${msg}`); if (BROADCAST) save(); process.exit(2); };
const head = (t) => log(`\n=== ${t} ===`);

// ------------------------------------------------------------------------------------------------
// Reads
// ------------------------------------------------------------------------------------------------
async function isExist(address, blockTag = 'latest') {
  if (LOCAL) return null;
  const r = await rpcRaw(RPC, 'eth_getProof', [address, [], blockTag]);
  if (typeof r.result?.isExist !== 'boolean') throw new Error(`eth_getProof gave no isExist for ${address}`);
  return r.result.isExist;
}

const challengeRead = (fn, args, blockNumber) =>
  client.readContract({ address: CHALLENGE_SPONSOR, abi: challengeAbi, functionName: fn, args, blockNumber });
const sponsorRead = (fn, args, blockNumber) =>
  client.readContract({ address: proof.sponsor.address, abi: art.abi, functionName: fn, args, blockNumber });

async function snapshot(label) {
  const block = await client.getBlock();
  const n = block.number;
  const snap = { label, blockNumber: n, blockTimestamp: block.timestamp, accounts: {} };
  for (const [role, address] of Object.entries(roles)) {
    const a = { address };
    a.phrsWei = await client.getBalance({ address, blockNumber: n });
    a.nonce = await client.getTransactionCount({ address, blockNumber: n });
    a.activated = await isExist(address, `0x${n.toString(16)}`);
    if (!LOCAL) {
      a.usdcUnits = await client.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [address], blockNumber: n });
      a.challengeBudgetWei = await challengeRead('remainingBudgetWei', [address], n);
      a.challengeGranted = await challengeRead('granted', [address], n);
    }
    snap.accounts[role] = a;
  }
  if (!LOCAL) {
    const [lockedWei, maxGasPriceWei, pendingExitWei] = await challengeRead('vaultStatus', [], n);
    snap.challengeSponsor = { address: CHALLENGE_SPONSOR, paused: await challengeRead('paused', [], n), lockedWei, maxGasPriceWei, pendingExitWei };
  }
  if (proof.sponsor?.address) {
    const s = proof.sponsor.address;
    snap.pharoShop = { address: s, vaultLockedWei: LOCAL ? null : await client.readContract({ address: SPONSOR_REGISTRY, abi: registryAbi, functionName: 'lockedBalanceOf', args: [s], blockNumber: n }), shops: {} };
    for (const [key, id] of Object.entries(proof.sponsor.shops ?? {})) {
      const [daily, spentToday, remaining] = await sponsorRead('shopBudget', [BigInt(id)], n);
      const customers = {};
      for (const role of ['A', 'B', 'C']) {
        const [activated, revoked, usedToday, remainingToday] = await sponsorRead('customerStatus', [BigInt(id), roles[role]], n);
        customers[role] = { activated, revoked, usedToday, remainingToday };
      }
      snap.pharoShop.shops[key] = { shopId: id, dailyBudgetWei: daily, spentTodayWei: spentToday, remainingWei: remaining, customers };
    }
  }
  return snap;
}

function printBalances(snap) {
  for (const [role, a] of Object.entries(snap.accounts)) {
    const extra = LOCAL ? '' : `  activated ${a.activated}  ChallengeSponsor budget ${phrs(a.challengeBudgetWei)}`;
    log(`  ${role.padEnd(5)} ${a.address}  ${phrs(a.phrsWei).padEnd(26)} nonce ${a.nonce}${extra}`);
  }
}

// ------------------------------------------------------------------------------------------------
// Guards
// ------------------------------------------------------------------------------------------------
function requireStage(name) {
  if (!proof.stages[name]?.complete) fail(`stage "${name}" isn't complete yet. Run it first (with --broadcast).`);
}

/** Each sending account must exist on chain and hold PHRS. Dry run: warn. Broadcast: stop. */
async function accountCheck(senders) {
  const problems = [];
  for (const role of senders) {
    const bal = await client.getBalance({ address: roles[role] });
    const exists = await isExist(roles[role]);
    log(`  account ${role} ${roles[role]}: ${phrs(bal)}${exists === null ? '' : `, activated ${exists}`}`);
    if (bal === 0n) problems.push(`${role} has no PHRS. Use the A/B/C accounts assigned at registration (they come pre-activated with a small diagnostic PHRS balance).`);
    else if (exists === false) problems.push(`${role} is not activated on Atlantic (never held PHRS), so the node refuses its transactions (errcode 80004).`);
  }
  for (const p of problems) log(`  ! ${p}`);
  if (problems.length && BROADCAST) fail('fix the accounts above first');
  return problems.length === 0;
}

/** The sender must keep FLOOR_WEI after paying the worst case of this step. */
async function checkFloor(role, worstWei) {
  const bal = await client.getBalance({ address: roles[role] });
  const after = bal - worstWei;
  const ok = after >= FLOOR_WEI;
  log(`  floor check: ${role} has ${phrs(bal)}, worst case ${phrs(worstWei)}, leaves ${phrs(after)} (floor ${phrs(FLOOR_WEI)}) → ${ok ? 'OK' : 'TOO LOW'}`);
  if (!ok && BROADCAST) fail(`${role} would drop below the ${phrs(FLOOR_WEI)} floor`);
  return ok;
}

// ------------------------------------------------------------------------------------------------
// Measuring one sent transaction: receipt, sender balance N−1 vs N, and extra reads at N−1 and N
// ------------------------------------------------------------------------------------------------
async function measure(hash, senderRole, extraReads = async () => ({})) {
  let rc = await waitReceipt(client, hash, 120_000);
  if (!rc) fail(`no receipt for ${hash} after 120 s. Rerun this stage later: it will look the hash up again.`);
  const n = rc.blockNumber;
  const sender = roles[senderRole];
  const before = await client.getBalance({ address: sender, blockNumber: n - 1n });
  const after = await client.getBalance({ address: sender, blockNumber: n });
  const fee = rc.gasUsed * rc.effectiveGasPrice;
  return {
    hash, explorer: LOCAL ? null : txUrl(hash), block: n,
    receipt: { type: rc.type, status: rc.status, gasUsed: rc.gasUsed, effectiveGasPrice: rc.effectiveGasPrice, fee, logs: rc.logs.length, contractAddress: rc.contractAddress ?? null },
    sender: { role: senderRole, address: sender, beforeWei: before, afterWei: after, deltaWei: after - before },
    ...(await extraReads(n, rc)),
    _rc: rc,
  };
}

// ------------------------------------------------------------------------------------------------
// Normal transactions (stage deploy and stage direct)
// ------------------------------------------------------------------------------------------------
async function normalStep(step, build, extraReads) {
  const done = proof.stages[step.stage]?.steps?.find((s) => s.id === step.id);
  if (done?.hash && done.receipt) { log(`  ${step.id}: already sent (${done.hash}), skipping`); return done; }

  const { to, data } = await build();
  const from = roles[step.from];
  let estimate;
  try {
    estimate = await estimateGas(RPC, { from, to, data });
  } catch (err) {
    if (BROADCAST) throw err;
    log(`  ${step.id}: ${step.label}\n  gas estimate not possible: ${err.message}`);
    return { ...step, dryRun: true, gasEstimate: null };
  }
  const gas = (estimate * 12n) / 10n;
  log(`  ${step.id}: ${step.label}`);
  log(`  gas estimate ${estimate}, limit ${gas} → costs ≤ ${phrs(gas * ONE_GWEI)} (plan ${phrs(step.planWei)})`);
  await checkFloor(step.from, gas * ONE_GWEI);
  if (!BROADCAST) return { ...step, dryRun: true, gasEstimate: estimate };

  let hash = done?.hash;
  if (!hash) {
    const nonce = await client.getTransactionCount({ address: from, blockTag: 'pending' });
    const sent = await sendNormal(RPC, acct[step.from], { to, data, gas, nonce });
    if (sent.error) fail(`${step.id} refused by the RPC: ${sent.error}`);
    hash = sent.hash;
    record(step.stage, { ...step, hash, sentAt: new Date().toISOString() });
    log(`  sent ${hash}`);
  }
  const m = await measure(hash, step.from, extraReads);
  const { _rc, ...out } = m;
  const result = { ...step, gasEstimate: estimate, gasLimit: gas, ...out };
  if (m.receipt.status !== 'success') { record(step.stage, result); fail(`${step.id} reverted (status ${m.receipt.status})`); }
  result.paidBy = -m.sender.deltaWei === m.receipt.fee ? 'sender (normal transaction)' : 'unclear';
  record(step.stage, result);
  log(`  status ${m.receipt.status}, gasUsed ${m.receipt.gasUsed}, fee ${phrs(m.receipt.fee)}, sender change ${phrs(m.sender.deltaWei)} → paid by ${result.paidBy}`);
  return { ...result, _rc };
}

function record(stage, stepResult) {
  proof.stages[stage] ??= { steps: [] };
  const list = proof.stages[stage].steps;
  const i = list.findIndex((s) => s.id === stepResult.id);
  if (i >= 0) list[i] = stepResult; else list.push(stepResult);
  save();
}

// ------------------------------------------------------------------------------------------------
// Payment contexts for PharoShopSponsor
// ------------------------------------------------------------------------------------------------
const activateData = (shopId) => encodeFunctionData({ abi: art.abi, functionName: 'activate', args: [BigInt(shopId), 0n, 0n, 0, `0x${'0'.repeat(64)}`, `0x${'0'.repeat(64)}`] });
const payData = (shopId) => encodeFunctionData({ abi: art.abi, functionName: 'pay', args: [BigInt(shopId), 1_000_000n, `0x${'0'.repeat(64)}`] });

function ctx({ sender, calls, payerData, gasLimit = CTX_GAS, maxFeePerGas = ONE_GWEI, nonce = 0n, chainId = CHAIN_ID }) {
  return { chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas: 0n, calls, payerData };
}
const call = (to, data, value = 0n) => ({ to, value, data });

/** checkPayment from `caller`, decoded to a readable reason. */
async function previewOurs(caller, c, blockNumber) {
  const [ok, reason, shopId, reservedWei] = await client.readContract({
    address: proof.sponsor.address, abi: art.abi, functionName: 'checkPayment', args: [c], account: caller, blockNumber,
  });
  return { ok, reason: ok ? 'approved' : (art.errorNames[reason] ?? reason), shopId, reservedWei };
}

async function passFor(shopKey, customerRole, validUntil) {
  return signPass(acct.owner, proof.sponsor.address, BigInt(proof.sponsor.shops[shopKey]), roles[customerRole], validUntil);
}

// ------------------------------------------------------------------------------------------------
// Stage: deploy (P1–P3)
// ------------------------------------------------------------------------------------------------
async function stageDeploy() {
  head(`Stage deploy ${BROADCAST ? '(BROADCAST)' : '(dry run)'} on ${LOCAL ? 'local rehearsal chain' : RPC}`);
  const chain = await client.getChainId();
  if (BigInt(chain) !== CHAIN_ID) fail(`wrong chain ${chain}`);
  await accountCheck(['C']);

  if (!proof.snapshots?.before) {
    const before = await snapshot('before-proof');
    log('Snapshot before (block', before.blockNumber.toString() + '):');
    printBalances(before);
    if (!LOCAL) {
      const cs = before.challengeSponsor;
      log(`  ChallengeSponsor paused ${cs.paused}, vault ${phrs(cs.lockedWei)}, cap ${formatGwei(cs.maxGasPriceWei)} gwei, pending exit ${phrs(cs.pendingExitWei)}`);
      if (cs.paused) fail('ChallengeSponsor is paused');
    }
    if (BROADCAST) {
      proof.snapshots = { before };
      writeFileSync(`${OUT}/snapshots/before-proof.json`, `${toJson(before)}\n`);
      save();
    }
  }

  const args = [USDC, SPONSOR_REGISTRY, GAS_LIMIT_CAP, ONE_GWEI, roles.C];
  const p1 = await normalStep(
    { stage: 'deploy', id: 'P1', from: 'C', label: 'deploy PharoShopSponsor (operator = C)', planWei: 5_100_000n * ONE_GWEI },
    async () => ({ to: undefined, data: encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args }) }),
  );
  if (!BROADCAST) {
    const nonce = await client.getTransactionCount({ address: roles.C });
    log(`\n  P2/P3 (registerShop x2, plan ${phrs(200_000n * ONE_GWEI)} each) can only be estimated once the contract exists.`);
    log(`  C's next nonce is ${nonce}, so the contract will be created by C's transaction with nonce ${nonce}.`);
    return;
  }
  proof.sponsor = { address: p1.receipt.contractAddress, deployTx: p1.hash, constructorArgs: args, shops: proof.sponsor?.shops ?? {} };
  save();
  log(`  PharoShopSponsor at ${proof.sponsor.address}${LOCAL ? '' : `  ${addrUrl(proof.sponsor.address)}`}`);

  for (const [id, key, shop] of [['P2', 'shopA', SHOP_A], ['P3', 'shopB', SHOP_B]]) {
    const res = await normalStep(
      { stage: 'deploy', id, from: 'C', label: `registerShop "${shop.name}" (payout + pass signer = owner, budget ${phrs(shop.budget)}/day, ${shop.limit} actions/customer/day)`, planWei: 200_000n * ONE_GWEI },
      async () => ({ to: proof.sponsor.address, data: encodeFunctionData({ abi: art.abi, functionName: 'registerShop', args: [shop.name, roles.owner, roles.owner, shop.budget, shop.limit] }) }),
    );
    if (!proof.sponsor.shops[key]) {
      const ev = res._rc.logs.map((l) => { try { return decodeEventLog({ abi: art.abi, ...l }); } catch { return null; } }).find((e) => e?.eventName === 'ShopRegistered');
      if (!ev) fail(`${id}: no ShopRegistered event`);
      proof.sponsor.shops[key] = ev.args.shopId.toString();
      save();
    }
    log(`  ${key} = shop id ${proof.sponsor.shops[key]}`);
  }
  proof.stages.deploy.complete = true;
  save();
  log('\nStage deploy done. Check the deploy and the two shops on the explorer, then run the next stage:');
  log('  npm run verify -- --stage direct            (dry run)');
}

// ------------------------------------------------------------------------------------------------
// Stage: direct willPay calls on our deployed contract (P4–P10) + free preview table
// ------------------------------------------------------------------------------------------------
async function stageDirect() {
  head(`Stage direct ${BROADCAST ? '(BROADCAST)' : '(dry run)'}`);
  requireStage('deploy');
  await accountCheck(['A', 'C']);
  const validUntil = BigInt(Math.floor(Date.now() / 1000) + 7 * 86400);
  proof.sponsor.passValidUntil ??= validUntil.toString();
  const until = BigInt(proof.sponsor.passValidUntil);
  const S = proof.sponsor.address;
  const passA1 = await passFor('shopA', 'A', until);
  const passA2 = await passFor('shopB', 'A', until);
  const shop1 = proof.sponsor.shops.shopA;
  const shop2 = proof.sponsor.shops.shopB;

  const steps = [
    { id: 'P4', from: 'A', expect: true, label: 'A asks willPay for activate at Shop A with its own pass', ctx: () => ctx({ sender: roles.A, calls: [call(S, activateData(shop1))], payerData: passA1 }) },
    { id: 'P5', from: 'C', expect: 'BadVoucher', label: "C asks willPay for activate at Shop A carrying A's pass (identity)", ctx: () => ctx({ sender: roles.C, calls: [call(S, activateData(shop1))], payerData: passA1 }) },
    { id: 'P6', from: 'A', expect: 'TargetNotAllowed', label: 'A asks willPay for a call to USDC transfer (call isolation)', ctx: () => ctx({ sender: roles.A, calls: [call(USDC, encodeFunctionData({ abi: usdcAbi, functionName: 'transfer', args: [roles.C, 1n] }))], payerData: passA1 }) },
    { id: 'P7', from: 'A', expect: 'GasLimitTooHigh', label: 'A asks willPay with gasLimit 300,001 (gas cap)', ctx: () => ctx({ sender: roles.A, calls: [call(S, activateData(shop1))], payerData: passA1, gasLimit: GAS_LIMIT_CAP + 1n }) },
    { id: 'P8', from: 'A', expect: true, label: "A asks willPay for activate at Shop B (uses Shop B's whole day budget)", ctx: () => ctx({ sender: roles.A, calls: [call(S, activateData(shop2))], payerData: passA2 }) },
    { id: 'P9', from: 'A', expect: 'ShopBudgetExhausted', after: 'P8', label: 'A asks again at Shop B (shop budget)', ctx: () => ctx({ sender: roles.A, calls: [call(S, activateData(shop2))], payerData: passA2 }) },
    { id: 'P10', from: 'A', expect: true, label: 'A asks again at Shop A (Shop A unaffected by Shop B)', ctx: () => ctx({ sender: roles.A, calls: [call(S, activateData(shop1))], payerData: passA1 }) },
  ];

  for (const st of steps) {
    const done = proof.stages.direct?.steps?.find((s) => s.id === st.id);
    if (done?.receipt) { log(`\n  ${st.id}: already sent (${done.hash}), skipping`); continue; }
    log('');
    const c = { ...st.ctx(), nonce: BigInt(await client.getTransactionCount({ address: roles[st.from], blockTag: 'pending' })) };
    const pre = await previewOurs(roles[st.from], c);
    const expectText = st.expect === true ? 'approved' : st.expect;
    const match = pre.reason === expectText;
    log(`  ${st.id} preview: ${pre.reason} (expected ${expectText}) ${match ? '✔' : '✘'}`);
    if (!match) {
      if (!BROADCAST) { log(st.after ? `  (dry run: expected only after ${st.after} is really sent)` : '  (dry run: this would stop the broadcast)'); continue; }
      fail(`${st.id} preview "${pre.reason}" differs from expected "${expectText}"`);
    }
    const shopId = pre.shopId;
    const res = await normalStep(
      { stage: 'direct', id: st.id, from: st.from, label: st.label, expect: expectText, planWei: (st.expect === true ? 170_000n : 100_000n) * ONE_GWEI, preview: pre, context: c },
      async () => ({ to: S, data: encodeFunctionData({ abi: art.abi, functionName: 'willPay', args: [c] }) }),
      async (n) => {
        const read = async (b) => {
          const [, spent] = await sponsorRead('shopBudget', [shopId], b);
          const [, , used] = await sponsorRead('customerStatus', [shopId, roles[st.from]], b);
          return { shopSpentWei: spent, customerUsed: used };
        };
        return { counters: { shopId, before: await read(n - 1n), after: await read(n) } };
      },
    );
    if (!BROADCAST) continue;
    const events = res._rc.logs
      .map((l) => { try { return decodeEventLog({ abi: art.abi, ...l }); } catch { return null; } })
      .filter((e) => e?.eventName === 'Sponsored');
    const approved = events.length === 1;
    const { before, after } = res.counters;
    const usedDelta = BigInt(after.customerUsed) - BigInt(before.customerUsed);
    const spentDelta = BigInt(after.shopSpentWei) - BigInt(before.shopSpentWei);
    const decision = { sponsoredEvent: approved ? { reservedWei: events[0].args.reservedWei } : null, customerUsedDelta: usedDelta, shopSpentDeltaWei: spentDelta };
    const consistent = approved
      ? usedDelta === 1n && spentDelta === c.gasLimit * c.maxFeePerGas
      : usedDelta === 0n && spentDelta === 0n;
    const { _rc, ...clean } = res;
    record('direct', { ...clean, decision, outcome: approved ? 'approved' : 'refused', matchesExpectation: (approved === (st.expect === true)) && consistent });
    log(`  on chain: ${approved ? 'APPROVED (Sponsored event)' : 'REFUSED (no event)'}, customer count +${usedDelta}, shop reserved +${phrs(spentDelta)} ${consistent ? '✔' : '✘'}`);
    if (approved !== (st.expect === true) || !consistent) fail(`${st.id} on-chain outcome doesn't match the expectation`);
  }

  // Free preview table: one allowed and one refused case per rule where a free read can show it.
  const table = await rulePreviews(passA1, passA2, until);
  if (BROADCAST) {
    proof.stages.direct.rulePreviews = table;
    proof.stages.direct.complete = true;
    save();
    log('\nStage direct done. Check the P4–P10 transactions, then dry-run the next stage:');
    log('  npm run verify -- --stage boundaries');
  }
}

async function rulePreviews(passA1, passA2, until) {
  const S = proof.sponsor.address;
  const block = await client.getBlockNumber();
  const s1 = proof.sponsor.shops.shopA;
  const s2 = proof.sponsor.shops.shopB;
  const base = (over = {}) => ctx({ sender: roles.A, calls: [call(S, activateData(s1))], payerData: passA1, ...over });
  const expired = await signPass(acct.owner, S, BigInt(s1), roles.A, 1n);
  const selfSigned = await signPass(acct.A, S, BigInt(s1), roles.A, until);
  const cases = [
    [1, 'allowed', 'A asks for itself', 'A', base()],
    [1, 'refused', 'C asks on A\'s behalf', 'C', base()],
    [2, 'allowed', 'chain 688689', 'A', base()],
    [2, 'refused', 'another chain id', 'A', base({ chainId: CHAIN_ID + 1n })],
    [3, 'allowed', 'one call', 'A', base()],
    [3, 'refused', 'two calls', 'A', base({ calls: [call(S, activateData(s1)), call(S, activateData(s1))] })],
    [4, 'allowed', 'target is PharoShopSponsor', 'A', base()],
    [4, 'refused', 'target is USDC', 'A', base({ calls: [call(USDC, encodeFunctionData({ abi: usdcAbi, functionName: 'transfer', args: [roles.C, 1n] }))] })],
    [5, 'allowed', 'value 0', 'A', base()],
    [5, 'refused', 'value 1 wei', 'A', base({ calls: [call(S, activateData(s1), 1n)] })],
    [6, 'allowed', 'activate before activation', 'A', base()],
    [6, 'refused', 'pay before activation', 'A', base({ calls: [call(S, payData(s1))] })],
    [6, 'refused', 'operator function setShopPaused', 'A', base({ calls: [call(S, encodeFunctionData({ abi: art.abi, functionName: 'setShopPaused', args: [BigInt(s1), true] }))] })],
    [7, 'allowed', 'Shop A exists and is open', 'A', base()],
    [7, 'refused', 'unknown shop 99', 'A', base({ calls: [call(S, activateData(99))] })],
    [8, 'allowed', 'own pass', 'A', base()],
    [8, 'refused', "C carries A's pass", 'C', base({ sender: roles.C })],
    [8, 'refused', 'expired pass', 'A', base({ payerData: expired })],
    [8, 'refused', 'pass signed by A itself', 'A', base({ payerData: selfSigned })],
    [9, 'allowed', 'gasLimit 300,000 (= cap)', 'A', base({ gasLimit: GAS_LIMIT_CAP })],
    [9, 'refused', 'gasLimit 300,001', 'A', base({ gasLimit: GAS_LIMIT_CAP + 1n })],
    [10, 'allowed', 'maxFeePerGas 1 gwei (= cap)', 'A', base()],
    [10, 'refused', 'maxFeePerGas 1 gwei + 1 wei', 'A', base({ maxFeePerGas: ONE_GWEI + 1n })],
    [11, 'allowed', 'A has actions left today at Shop A', 'A', base()],
    [12, 'allowed', 'Shop A budget covers 200k gas', 'A', base()],
    [12, 'refused', 'Shop B budget used up (after P8)', 'A', base({ calls: [call(S, activateData(s2))], payerData: passA2 })],
  ];
  log(`\n  Free preview table (checkPayment from the real caller, block ${block}):`);
  const rows = [];
  for (const [rule, kind, label, caller, c] of cases) {
    const p = await previewOurs(roles[caller], c, block);
    const good = kind === 'allowed' ? p.ok : !p.ok;
    rows.push({ rule, kind, label, caller, result: p.reason, asExpected: good });
    log(`   rule ${String(rule).padStart(2)} ${kind.padEnd(7)} ${label.padEnd(40)} → ${p.reason} ${good ? '✔' : '✘'}`);
  }
  log('   rule 11 refused (daily limit) needs 5 approvals in a day; it is covered by the 89 local tests, not spent on chain.');
  return { block, rows };
}

// ------------------------------------------------------------------------------------------------
// Stages boundaries (S1–S6) and control (S7): real 0x53 through ChallengeSponsor
// ------------------------------------------------------------------------------------------------
const runData = (x) => encodeFunctionData({ abi: referenceAppAbi, functionName: 'run', args: [x] });
const S_STEPS = [
  { stage: 'boundaries', id: 'S1', from: 'A', expect: 'Approved', label: 'A run(1): approved baseline', tx: { to: REFERENCE_APP, data: runData(1n) } },
  { stage: 'boundaries', id: 'S2', from: 'C', expect: 'InsufficientBudget', label: "BOUNDARY identity: C run(1) with payerData claiming to be A", tx: { to: REFERENCE_APP, data: runData(1n), payerData: 'A' } },
  { stage: 'boundaries', id: 'S3', from: 'A', expect: 'WrongSelector', label: 'BOUNDARY call isolation: A calls ping() instead of run()', tx: { to: REFERENCE_APP, data: encodeFunctionData({ abi: referenceAppAbi, functionName: 'ping' }) } },
  { stage: 'boundaries', id: 'S4', from: 'A', expect: 'GasLimitTooHigh', label: 'BOUNDARY gas cap: A run(1) with gasLimit 300,001', tx: { to: REFERENCE_APP, data: runData(1n), gasLimit: 300_001n } },
  { stage: 'boundaries', id: 'S5', from: 'A', expect: 'NonZeroValue', label: 'BOUNDARY value: A run(1) sending 1 wei', tx: { to: REFERENCE_APP, data: runData(1n), value: 1n } },
  { stage: 'boundaries', id: 'S6', from: 'A', expect: 'Approved', appRevert: true, label: 'A run(0): approved, then ReferenceApp reverts (ZeroInput)', tx: { to: REFERENCE_APP, data: runData(0n) } },
  { stage: 'control', id: 'S7', from: 'B', expect: 'Approved', label: "CONTROL: B run(1), after all boundaries", tx: { to: REFERENCE_APP, data: runData(1n) } },
];

async function stage53(stage) {
  head(`Stage ${stage} ${BROADCAST ? '(BROADCAST)' : '(dry run)'} via ChallengeSponsor ${CHALLENGE_SPONSOR}`);
  if (LOCAL) fail('0x53 stages need Atlantic (ChallengeSponsor does not exist on a local chain)');
  if (BROADCAST) requireStage(stage === 'control' ? 'boundaries' : 'direct');
  if (await challengeRead('paused', [])) fail('ChallengeSponsor is paused');
  await accountCheck(stage === 'control' ? ['B'] : ['A', 'C']);

  for (const st of S_STEPS.filter((s) => s.stage === stage)) {
    log('');
    const done = proof.stages[stage]?.steps?.find((s) => s.id === st.id);
    if (done?.receipt) { log(`  ${st.id}: already sent (${done.hash}), skipping`); continue; }
    if (st.from === 'B' && stage !== 'control') fail('B may only send its control');
    const account = acct[st.from];
    const nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' });
    const payerData = st.tx.payerData === 'A' ? encodeAbiParameters([{ type: 'address' }], [roles.A]) : '0x';
    const tx = {
      chainId: CHAIN_ID, nonce, maxPriorityFeePerGas: 0n, maxFeePerGas: ONE_GWEI, gasLimit: st.tx.gasLimit ?? S_GAS,
      to: st.tx.to, value: st.tx.value ?? 0n, data: st.tx.data, payer: CHALLENGE_SPONSOR, payerData,
    };
    const c = ctx({ sender: account.address, nonce: BigInt(nonce), gasLimit: tx.gasLimit, calls: [call(tx.to, tx.data, tx.value)], payerData });
    const [decisionIdx, reserveWei, remainingWei] = await challengeRead('checkPayment', [c]);
    const decision = CHALLENGE_DECISIONS[decisionIdx] ?? `#${decisionIdx}`;
    const ok = decision === st.expect;
    log(`  ${st.id}: ${st.label}`);
    log(`  preview (ChallengeSponsor.checkPayment): ${decision} (expected ${st.expect}) ${ok ? '✔' : '✘'}  reserve ${phrs(reserveWei)}, ${st.from}'s budget ${phrs(remainingWei)}`);
    const worst = tx.gasLimit * ONE_GWEI + tx.value;
    log(`  if declined, ${st.from} pays at most ${phrs(worst)} (full gas limit${tx.value ? ' + value' : ''})`);
    await checkFloor(st.from, worst);
    if (!ok && decision === 'InsufficientBudget' && st.from !== 'C') {
      log(`  ! ${st.from} has no ChallengeSponsor budget. The organizers grant budgets to registered A and B accounts; an address that was never granted behaves like C.`);
    }
    if (!ok) {
      if (!BROADCAST) { log('  (dry run: this would stop the broadcast)'); continue; }
      fail(`${st.id} preview "${decision}" differs from expected "${st.expect}"`);
    }
    if (!BROADCAST) continue;

    let hash = done?.hash;
    if (!hash) {
      const { raw, hash: h } = await signSponsored(account, tx);
      const sent = await rpcRaw(RPC, 'eth_sendRawTransaction', [raw]);
      if (sent.error) fail(`${st.id} refused by the RPC before inclusion: ${sent.error.message}`);
      hash = h;
      record(stage, { ...st, hash, tx, preview: { decision, reserveWei, remainingWei }, sentAt: new Date().toISOString() });
      log(`  sent ${hash}`);
    }
    const m = await measure(hash, st.from, async (n) => {
      const bud = async (b) => challengeRead('remainingBudgetWei', [account.address], b);
      const vault = async (b) => client.readContract({ address: SPONSOR_REGISTRY, abi: registryAbi, functionName: 'lockedBalanceOf', args: [CHALLENGE_SPONSOR], blockNumber: b });
      const bBud = await bud(n - 1n); const aBud = await bud(n);
      const bV = await vault(n - 1n); const aV = await vault(n);
      const bControl = await challengeRead('remainingBudgetWei', [roles.B], n);
      return {
        quota: { beforeWei: bBud, afterWei: aBud, deltaWei: aBud - bBud },
        bQuotaAtBlockWei: bControl,
        vault: { beforeWei: bV, afterWei: aV, deltaWei: aV - bV },
        settlement: await sponsoredInBlock(RPC, client, n, CHALLENGE_SPONSOR),
      };
    });
    const { _rc, ...out } = m;
    const events = _rc.logs
      .map((l) => { try { return decodeEventLog({ abi: challengeAbi, ...l }); } catch { return null; } })
      .filter((e) => e?.eventName === 'QuotaReserved');
    const fee = m.receipt.fee;
    const senderPaid = -m.sender.deltaWei;
    let paidBy = 'unclear';
    if (m.sender.deltaWei === 0n) paidBy = 'sponsor (ChallengeSponsor vault)';
    else if (senderPaid === fee) paidBy = 'sender';
    const approved = m.quota.deltaWei < 0n;
    const outcome = approved ? (m.receipt.status === 'success' ? 'approved' : 'approved, app reverted') : 'declined';
    const expectedOutcome = st.expect === 'Approved' ? (st.appRevert ? 'approved, app reverted' : 'approved') : 'declined';
    const consistent = outcome === expectedOutcome
      && (approved ? paidBy.startsWith('sponsor') && -m.quota.deltaWei === tx.gasLimit * tx.maxFeePerGas : paidBy === 'sender' && m.quota.deltaWei === 0n);
    const result = { ...st, hash, tx, preview: { decision, reserveWei, remainingWei }, ...out, quotaReservedEvent: events[0]?.args ?? null, outcome, paidBy, matchesExpectation: consistent };
    record(stage, result);
    log(`  receipt: status ${m.receipt.status}, gasUsed ${m.receipt.gasUsed}, price ${formatGwei(m.receipt.effectiveGasPrice)} gwei, fee ${phrs(fee)}`);
    log(`  sender change ${phrs(m.sender.deltaWei)}, ${st.from}'s quota change ${phrs(m.quota.deltaWei)}, vault change ${phrs(m.vault.deltaWei)}`);
    log(`  → ${outcome}; gas paid by ${paidBy} ${consistent ? '✔' : '✘'}   ${txUrl(hash)}`);
    if (!consistent) fail(`${st.id} outcome doesn't match the expectation; nothing more will be sent`);
    if (!approved && senderPaid > worst) fail(`${st.id} cost ${phrs(senderPaid)}, more than the planned worst case`);
  }
  if (BROADCAST) {
    proof.stages[stage].complete = true;
    save();
    log(stage === 'boundaries'
      ? `\nStage boundaries done. Check S1–S6, then dry-run B's control:\n  npm run verify -- --stage control`
      : `\nStage control done. Write the report (free):\n  npm run verify -- --stage report`);
  }
}

// ------------------------------------------------------------------------------------------------
// Stage: report (free): after-snapshot, quota reconciliation, PROOF.md and FEE_ATTRIBUTION.md
// ------------------------------------------------------------------------------------------------
async function stageReport() {
  head('Stage report (free reads only)');
  requireStage('control');
  const after = await snapshot('after-proof');
  proof.snapshots.after = after;
  writeFileSync(`${OUT}/snapshots/after-proof.json`, `${toJson(after)}\n`);
  log('Snapshot after (block', after.blockNumber.toString() + '):');
  printBalances(after);

  const before = proof.snapshots.before;
  const s53 = [...proof.stages.boundaries.steps, ...proof.stages.control.steps];
  const direct = proof.stages.direct.steps;
  const recon = {};
  for (const role of ['A', 'B', 'C']) {
    const reserved = s53.filter((s) => s.from === role && s.outcome.startsWith('approved')).reduce((t, s) => t + BigInt(s.tx.gasLimit) * BigInt(s.tx.maxFeePerGas), 0n);
    const b = BigInt(before.accounts[role].challengeBudgetWei);
    const a = BigInt(after.accounts[role].challengeBudgetWei);
    recon[role] = { beforeWei: b, reservedByApprovedTxsWei: reserved, afterWei: a, reconciles: b - reserved === a };
  }
  const deploySteps = proof.stages.deploy.steps;
  const all = [...deploySteps, ...direct, ...s53];
  const paidByRole = {};
  for (const s of all) paidByRole[s.from] = (paidByRole[s.from] ?? 0n) - BigInt(s.sender.deltaWei);
  proof.reconciliation = { challengeSponsorQuota: recon, phrsPaidByEachAccountWei: paidByRole };
  save();

  // Our contract's counters, read at the block of the last direct step (daily windows reset at midnight UTC).
  const lastDirectBlock = BigInt(direct.at(-1).block);
  const ours = {};
  for (const key of ['shopA', 'shopB']) {
    const id = BigInt(proof.sponsor.shops[key]);
    const [, spent] = await sponsorRead('shopBudget', [id], lastDirectBlock);
    const [, , used] = await sponsorRead('customerStatus', [id, roles.A], lastDirectBlock);
    const approvedHere = direct.filter((s) => s.outcome === 'approved' && BigInt(s.counters.shopId) === id);
    ours[key] = { shopId: id, aUsed: used, approvedDirectCalls: approvedHere.length, spentWei: spent, expectedSpentWei: approvedHere.reduce((t, s) => t + BigInt(s.context.gasLimit) * BigInt(s.context.maxFeePerGas), 0n) };
  }
  proof.reconciliation.pharoShopCounters = { atBlock: lastDirectBlock, shops: ours };
  save();

  writeFileSync(`${OUT}/FEE_ATTRIBUTION.md`, feeAttributionMd(all, recon, ours));
  writeFileSync(`${OUT}/PROOF.md`, proofMd(all, recon));
  log(`\nWrote ${OUT}/PROOF.md, ${OUT}/FEE_ATTRIBUTION.md, ${OUT}/proof.json, ${OUT}/snapshots/after-proof.json`);
  for (const [r, x] of Object.entries(recon)) log(`  ChallengeSponsor quota ${r}: ${phrs(x.beforeWei)} − ${phrs(x.reservedByApprovedTxsWei)} = ${phrs(x.afterWei)} ${x.reconciles ? '✔' : '✘'}`);
}

const link = (s) => (s.explorer ? `[${s.hash.slice(0, 10)}…](${s.explorer})` : s.hash.slice(0, 10));
const p = (w) => phrs(BigInt(w)).replace(' PHRS', '');

function feeAttributionMd(all, recon, ours) {
  const L = [];
  L.push('# Fee attribution', '');
  L.push('Who paid the gas for every transaction in the proof, from **receipts and sender balances**',
    'read at block N−1 and N. Vault changes are listed as settlement records, never as the proof on',
    'their own. All amounts are in PHRS. Generated by `npm run verify -- --stage report`.', '');
  L.push('## Rules this table checks', '',
    '| Case | Sender balance change | Quota change | Who pays |', '|---|---|---|---|',
    '| Normal transaction (deploy, setup, direct `willPay` call) | −(gasUsed × price) | n/a | sender |',
    '| 0x53, sponsor approved | **0** | −(gasLimit × maxFeePerGas) | sponsor vault |',
    '| 0x53, sponsor declined | −(gasUsed × price) | 0 | sender |',
    '| 0x53, approved, then the app reverted | **0** | −(gasLimit × maxFeePerGas) | sponsor vault (quota still used) |', '');
  L.push('## Every transaction', '',
    '| Step | What | From | Kind | Tx | Block | Status | gasUsed | Fee | Sender change | Quota change | Vault change N−1→N (settlement) | Outcome | Paid by |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of all) {
    const is53 = !!s.tx;
    const quota = is53 ? p(s.quota.deltaWei) : (s.decision ? `customer +${s.decision.customerUsedDelta}, shop +${p(s.decision.shopSpentDeltaWei)}` : '');
    let vault = '';
    if (is53) {
      const others = s.settlement.items.filter((i) => i.hash !== s.hash).length;
      const approved = s.outcome.startsWith('approved');
      const settles = approved ? -BigInt(s.vault.deltaWei) === BigInt(s.receipt.fee) : BigInt(s.vault.deltaWei) === 0n;
      vault = `${p(s.vault.deltaWei)} (${others ? `+${others} other 0x53 naming the sponsor in this block` : 'only 0x53 naming the sponsor in this block'}; ${approved ? 'vault paid this fee' : 'vault paid nothing'} ${settles ? '✔' : '✘'})`;
    }
    const outcome = s.outcome ?? (s.id === 'P1' ? 'deployed' : 'done');
    L.push(`| ${s.id} | ${s.label} | ${s.from} | ${is53 ? '0x53' : 'normal'} | ${link(s)} | ${s.block} | ${s.receipt.status} | ${s.receipt.gasUsed} | ${p(s.receipt.fee)} | ${p(s.sender.deltaWei)} | ${quota} | ${vault} | ${outcome} | ${s.paidBy} |`);
  }
  L.push('', '## Quota reconciliation (ChallengeSponsor)', '',
    '| Account | Before | Reserved by its approved 0x53 | After | Reconciles |', '|---|---|---|---|---|');
  for (const [r, x] of Object.entries(recon)) L.push(`| ${r} | ${p(x.beforeWei)} | ${p(x.reservedByApprovedTxsWei)} | ${p(x.afterWei)} | ${x.reconciles ? 'yes' : '**no**'} |`);
  L.push('', "B's quota is untouched by every boundary step: it changes only at S7, by exactly S7's own reservation.");
  L.push('', '## PharoShopSponsor counters (after the direct calls)', '',
    '| Shop | A\'s count | Approved direct calls | Reserved | Expected | Match |', '|---|---|---|---|---|---|');
  for (const [k, x] of Object.entries(ours)) L.push(`| ${k} (id ${x.shopId}) | ${x.aUsed} | ${x.approvedDirectCalls} | ${p(x.spentWei)} | ${p(x.expectedSpentWei)} | ${BigInt(x.spentWei) === BigInt(x.expectedSpentWei) && BigInt(x.aUsed) === BigInt(x.approvedDirectCalls) ? 'yes' : '**no**'} |`);
  L.push('', '## Expected protocol behaviour vs discrepancies', '',
    '- A declined 0x53 is **included** with status 0 and the **sender pays** the gas used. This is documented Atlantic behaviour, not a bug.',
    '- An approved 0x53 whose app call reverts still uses quota and is paid by the sponsor. Also documented.',
    '- A refused direct `willPay` call has status 1: the function ran and returned `false`. Expected for a normal call.',
    '- Our direct calls are normal transactions. They prove the policy\'s decisions, not gas sponsorship by PharoShopSponsor (its vault is unfunded).');
  const bad = all.filter((s) => s.matchesExpectation === false || s.paidBy === 'unclear');
  L.push(bad.length ? `- **Discrepancies found:** ${bad.map((s) => s.id).join(', ')}. See proof.json.` : '- **Discrepancies found: none.** Every transaction matched its expected payer and quota change.');
  return `${L.join('\n')}\n`;
}

function proofMd(all, recon) {
  const L = ['# PharoShop on-chain proof', '',
    `Network: Pharos Atlantic (chain ${CHAIN_ID}). PharoShopSponsor: [\`${proof.sponsor.address}\`](${addrUrl(proof.sponsor.address)}).`,
    `ChallengeSponsor: [\`${CHALLENGE_SPONSOR}\`](${addrUrl(CHALLENGE_SPONSOR)}). Plan: \`docs/ONCHAIN_PLAN.md\`. Fees: \`FEE_ATTRIBUTION.md\`.`, '',
    '| Step | What | From | Expected | Result | Tx |', '|---|---|---|---|---|---|'];
  for (const s of all) L.push(`| ${s.id} | ${s.label} | ${s.from} | ${s.expect ?? '—'} | ${s.outcome ?? s.receipt.status} | ${link(s)} |`);
  L.push('', `Snapshots: \`snapshots/before-proof.json\` (block ${proof.snapshots.before.blockNumber}), \`snapshots/after-proof.json\` (block ${proof.snapshots.after.blockNumber}).`);
  L.push(`Quota reconciliation: ${Object.entries(recon).map(([r, x]) => `${r} ${x.reconciles ? '✔' : '✘'}`).join(', ')}.`);
  return `${L.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------------
try {
  if (STAGE === 'deploy') await stageDeploy();
  else if (STAGE === 'direct') await stageDirect();
  else if (STAGE === 'boundaries' || STAGE === 'control') await stage53(STAGE);
  else await stageReport();
} catch (err) {
  fail(`${err.shortMessage ?? err.message}${/fetch failed|timed out|took too long/i.test(err.message) ? '\n  The RPC did not answer (public limit: 500 requests / 5 min). Wait a few minutes and rerun; sent steps are never resent.' : ''}`);
}
if (!BROADCAST && STAGE !== 'report') log(`\nDRY RUN: nothing was sent. Add --broadcast to send this stage.`);
