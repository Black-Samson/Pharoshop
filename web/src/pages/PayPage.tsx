import { useEffect, useState } from 'react';
import { isAddress, type Address } from 'viem';
import {
  ONE_GWEI, PASS_VALID_UNTIL, buildCtx, check, passFor, readCustomer, readShop, refusalMessage,
  usdcTransferCall, type Action, type Ctx, type Refusal, type ShopInfo,
} from '../chain';
import activityFile from '../data/proof-activity.json';
import { Explained, LoadError, NotSentNotice } from './common';

const ACCOUNTS = activityFile.accounts as Record<string, Address>;
const VIEWERS: { label: string; address: Address }[] = [
  { label: 'Customer A (has a pass from both shops)', address: ACCOUNTS.A },
  { label: 'Customer B (has a pass from both shops)', address: ACCOUNTS.B },
  { label: 'Stranger C (no pass)', address: ACCOUNTS.C },
];

type Customer = Awaited<ReturnType<typeof readCustomer>>;
type Outcome = { ok: boolean; reason: Refusal | null; title: string };

export function PayPage({ id }: { id: bigint }) {
  const [shop, setShop] = useState<ShopInfo | null | undefined>(undefined);
  const [viewer, setViewer] = useState<Address>(ACCOUNTS.A);
  const [custom, setCustom] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const who = (isAddress(custom) ? custom : viewer) as Address;
  const pass = passFor(id, who);

  useEffect(() => {
    setShop(undefined);
    readShop(id).then(setShop).catch(() => setError('Couldn’t reach Pharos Atlantic. Check your connection and reload.'));
  }, [id]);

  useEffect(() => {
    setCustomer(null);
    setOutcome(null);
    readCustomer(id, who).then(setCustomer).catch(() => setError('Couldn’t reach Pharos Atlantic. Check your connection and reload.'));
  }, [id, who]);

  if (error) return <LoadError message={error} />;
  if (shop === undefined) return <p>Loading the shop from Pharos Atlantic…</p>;
  if (shop === null) return <p>{refusalMessage('UnknownShop', '')}</p>;

  const action: Action = customer?.activated ? 'pay' : 'activate'; // used by the refused-case examples
  const left = customer?.remainingToday ?? shop.limit;

  async function run(ctx: Ctx, title: string) {
    setBusy(true);
    try {
      const r = await check(ctx);
      setOutcome({ ok: r.ok, reason: r.reason, title });
    } catch {
      setOutcome({ ok: false, reason: null, title });
    } finally {
      setBusy(false);
    }
  }

  const ACT = 'Activate with this shop', PAY = 'Pay 10 USDC';
  const isMain = outcome?.title === ACT || outcome?.title === PAY;
  const mainOk = outcome?.ok && isMain;

  // Refused cases a visitor can try, each matching a step of our on-chain proof.
  const cases: { label: string; proof?: string; ctx: Ctx }[] = [
    { label: 'Someone else uses Customer A’s pass', proof: 'P5', ctx: buildCtx(ACCOUNTS.C, 'activate', id, passFor(id, ACCOUNTS.A)) },
    { label: 'Ask the shop to pay gas for a USDC transfer to another contract', proof: 'P6', ctx: { ...buildCtx(who, action, id, pass), calls: [usdcTransferCall(shop.payout)] } },
    { label: 'Ask for more gas than the shop allows (300,001)', proof: 'P7', ctx: buildCtx(who, action, id, pass, { gasLimit: 300_001n }) },
    { label: 'Send 1 wei of PHRS along with the payment', ctx: buildCtx(who, action, id, pass, { calls: [{ ...buildCtx(who, action, id, pass).calls[0], value: 1n }] }) },
    { label: 'Offer a gas price above the shop’s cap (2 gwei)', ctx: buildCtx(who, action, id, pass, { maxFeePerGas: 2n * ONE_GWEI }) },
  ];
  const overBudget = shop.remaining / ONE_GWEI + 1n;
  if (overBudget <= 300_000n) {
    cases.push({ label: 'Ask for more gas than this shop has left today', proof: 'P9', ctx: buildCtx(who, action, id, pass, { gasLimit: overBudget }) });
  }

  return (
    <>
      <h1>{shop.name}</h1>
      <div className="sign">
        <div className="price num">10<span>USDC</span></div>
        <div className="sub">You pay exactly 10 USDC. Nothing else.</div>
      </div>
      <div className="ribbon">Gas paid by {shop.name.split(' - ')[0]}</div>

      <div className="meter" aria-live="polite">
        {customer === null ? <span>Reading your free payments…</span> : (
          <>
            <span className="num">{left} of {shop.limit} free payments left today</span>
            <div className="bar"><div style={{ width: `${(left / shop.limit) * 100}%` }} /></div>
            <p className="small">
              {customer.activated ? 'Activated with this shop.' : 'Not activated with this shop yet. You do it once; the shop pays the gas.'}
              {customer.revoked && ' This wallet has been turned off by the shop.'}
              {shop.paused && ' The shop has paused gas-free payments.'}
            </p>
          </>
        )}
      </div>

      {mainOk ? (
        <>
          <div className="btn done" role="status">
            {outcome?.title === PAY ? 'Approved: 10 USDC' : 'Activation approved'} · gas paid by {shop.name.split(' - ')[0]}
          </div>
          <p className="done-link">
            The live contract approved this exact request, so {shop.name} would pay the gas. Check only, not sent.{' '}
            <button className="link" onClick={() => setOutcome(null)}>Check again</button>
          </p>
        </>
      ) : (
        <div className="actions">
          {!customer?.activated && (
            <button className="btn" onClick={() => run(buildCtx(who, 'activate', id, pass), ACT)} disabled={busy || customer === null}>
              {busy && outcome === null ? 'Checking with the shop’s contract…' : ACT}
            </button>
          )}
          <button className={customer?.activated ? 'btn' : 'btn secondary'} onClick={() => run(buildCtx(who, 'pay', id, pass), PAY)} disabled={busy || customer === null}>
            {PAY}
          </button>
        </div>
      )}
      {outcome && isMain && !mainOk && <Explained outcome={outcome} shopName={shop.name} limit={shop.limit} />}

      <NotSentNotice />

      <label className="field" htmlFor="viewer">Look at this page as</label>
      <select id="viewer" value={isAddress(custom) ? '' : viewer} onChange={(e) => { setCustom(''); setViewer(e.target.value as Address); }}>
        {VIEWERS.map((v) => <option key={v.address} value={v.address}>{v.label}</option>)}
        {isAddress(custom) && <option value="">Your own address</option>}
      </select>
      <label className="field" htmlFor="custom">Or paste any wallet address</label>
      <input id="custom" inputMode="text" autoComplete="off" spellCheck={false} placeholder="0x…" value={custom} onChange={(e) => setCustom(e.target.value.trim())} />
      <p className="small">
        {pass ? `This wallet has a pass from ${shop.name}, valid until ${PASS_VALID_UNTIL.toLocaleDateString()}.` : `This wallet has no pass from ${shop.name}, so the contract will refuse it.`}
      </p>

      <h2>Try a refused request</h2>
      <p className="small">Each one asks the live contract. The refusal names are the contract’s own; “proof” marks the cases we also sent on chain.</p>
      <ul className="cases">
        {cases.map((c) => (
          <li key={c.label}>
            <button onClick={() => run(c.ctx, c.label)} disabled={busy}>{c.label}</button>
            {c.proof && <span className="small"> · proof {c.proof}</span>}
            {outcome?.title === c.label && <Explained outcome={outcome} shopName={shop.name} limit={shop.limit} />}
          </li>
        ))}
      </ul>
    </>
  );
}
