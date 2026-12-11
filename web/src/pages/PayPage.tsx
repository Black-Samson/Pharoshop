import { useEffect, useRef, useState } from 'react';
import type { Address } from 'viem';
import {
  ONE_GWEI, PASS_VALID_UNTIL, buildCtx, check, passFor, readCustomer, readShop, refusalMessage, txUrl,
  usdcTransferCall, type Ctx, type Refusal, type ShopInfo,
} from '../chain';
import proofFile from '../data/proof-activity.json';
import { HowItWorks, LoadError } from './common';

const ACCOUNTS = proofFile.accounts as Record<string, Address>;
const WALLETS: { label: string; address: Address }[] = [
  { label: 'Customer A', address: ACCOUNTS.A },
  { label: 'Customer B', address: ACCOUNTS.B },
  { label: 'Stranger C (no pass)', address: ACCOUNTS.C },
];
const nameOf = (a: Address) => WALLETS.find((w) => w.address === a)?.label ?? a;

// The on-chain proof transaction showing the same decision (proof/PROOF.md).
const STEP: Record<string, string> = Object.fromEntries([...proofFile.activity, ...proofFile.sponsored].map((s) => [s.id, s.hash]));
const PROOF: Partial<Record<Refusal | 'approved', { id: string; note: string }>> = {
  approved: { id: 'P4', note: 'Approval recorded on chain' },
  BadVoucher: { id: 'P5', note: 'Same refusal on chain' },
  TargetNotAllowed: { id: 'P6', note: 'Same refusal on chain' },
  GasLimitTooHigh: { id: 'P7', note: 'Same refusal on chain' },
  ShopBudgetExhausted: { id: 'P9', note: 'Same refusal on chain' },
  ValueNotAllowed: { id: 'S5', note: 'Real 0x53 with value, declined on chain' },
};

type Entry = { key: number; at: Date; title: string; who: string; ok: boolean; reason: Refusal | null; message: string };
type Customer = Awaited<ReturnType<typeof readCustomer>>;
const ACT = 'Activate with this shop';
const PAY = 'Pay 10 USDC';
const OFFLINE = 'Couldn’t reach Pharos Atlantic. Check your connection and try again.';

export function PayPage({ id }: { id: bigint }) {
  const [shop, setShop] = useState<ShopInfo | null | undefined>(undefined);
  const [who, setWho] = useState<Address>(ACCOUNTS.A);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [log, setLog] = useState<Entry[]>([]);
  const nextKey = useRef(1);

  useEffect(() => {
    setShop(undefined);
    readShop(id).then(setShop).catch(() => setError(OFFLINE));
  }, [id]);

  useEffect(() => {
    setCustomer(null);
    setDone(null);
    readCustomer(id, who).then(setCustomer).catch(() => setError(OFFLINE));
  }, [id, who]);

  if (error) return <LoadError message={error} />;
  if (shop === undefined) return <p className="loading">Loading the shop from Pharos Atlantic…</p>;
  if (shop === null) return <LoadError message={refusalMessage('UnknownShop', '')} />;

  const s = shop;
  const shortName = s.name.split(' - ')[0];
  const pass = passFor(id, who);
  const action = customer?.activated ? 'pay' : 'activate';
  const left = customer?.remainingToday ?? s.limit;

  async function run(title: string, ctx: Ctx) {
    setBusy(title);
    setDone(null);
    let entry: Omit<Entry, 'key' | 'at'>;
    try {
      const r = await check(ctx);
      entry = {
        title, who: nameOf(ctx.sender), ok: r.ok, reason: r.reason,
        message: r.ok ? `${shortName} would pay the gas.` : r.reason ? refusalMessage(r.reason, s.name, s.limit) : 'Refused for an unknown reason.',
      };
      if (r.ok && (title === ACT || title === PAY)) setDone(title);
    } catch {
      entry = { title, who: nameOf(ctx.sender), ok: false, reason: null, message: OFFLINE };
    }
    setLog((l) => [{ ...entry, key: nextKey.current++, at: new Date() }, ...l].slice(0, 30));
    setBusy(null);
  }

  const base = () => buildCtx(who, action, id, pass);
  const breakers: { label: string; hint: string; ctx: () => Ctx }[] = [
    { label: 'Use another wallet’s pass', hint: 'Stranger C sends Customer A’s pass', ctx: () => buildCtx(ACCOUNTS.C, 'activate', id, passFor(id, ACCOUNTS.A)) },
    { label: 'Call a different contract', hint: 'A USDC transfer, not the shop', ctx: () => ({ ...base(), calls: [usdcTransferCall(s.payout)] }) },
    { label: 'Ask for too much gas', hint: 'Gas limit 300,001; the cap is 300,000', ctx: () => buildCtx(who, action, id, pass, { gasLimit: 300_001n }) },
    { label: 'Send PHRS along', hint: '1 wei attached to the call', ctx: () => ({ ...base(), calls: [{ ...base().calls[0], value: 1n }] }) },
    { label: 'Offer a higher gas price', hint: '2 gwei; the cap is 1 gwei', ctx: () => buildCtx(who, action, id, pass, { maxFeePerGas: 2n * ONE_GWEI }) },
  ];

  return (
    <div className="split">
      <section className="checkout" aria-label="Checkout">
        <div className="card">
          <header className="card-head">
            <h1>{s.name}</h1>
            <span className={`chip${customer?.activated ? ' chip-ok' : ''}`}>
              {customer === null ? 'Checking…' : customer.activated ? 'Activated' : 'Not activated yet'}
            </span>
          </header>

          <div className="signboard">
            <div className="price num">10<span>USDC</span></div>
            <div className="ribbon">Gas paid by {shortName}</div>
          </div>

          <label className="field">
            <span>Paying as</span>
            <select value={who} onChange={(e) => setWho(e.target.value as Address)}>
              {WALLETS.map((w) => <option key={w.address} value={w.address}>{w.label}</option>)}
            </select>
          </label>

          <div className="quota" aria-live="polite">
            <div className="num">{customer === null ? 'Reading your free payments…' : `${left} of ${s.limit} free payments left today`}</div>
            <div className="segments" aria-hidden="true">
              {Array.from({ length: s.limit }, (_, i) => <span key={i} className={i < left ? 'on' : ''} />)}
            </div>
          </div>

          {done ? (
            <div className="confirm" role="status">
              <strong>{done === PAY ? 'Approved: 10 USDC' : 'Activation approved'} · gas paid by {shortName}</strong>
              <span>Check only, not sent. <button className="link link-light" onClick={() => setDone(null)}>Check again</button></span>
            </div>
          ) : (
            <div className="actions">
              {!customer?.activated && (
                <button className="btn" disabled={!!busy || customer === null} onClick={() => run(ACT, buildCtx(who, 'activate', id, pass))}>
                  {busy === ACT ? 'Asking the contract…' : ACT}
                </button>
              )}
              <button className={customer?.activated ? 'btn' : 'btn btn-quiet'} disabled={!!busy || customer === null} onClick={() => run(PAY, buildCtx(who, 'pay', id, pass))}>
                {busy === PAY ? 'Asking the contract…' : PAY}
              </button>
            </div>
          )}

          <p className="oneliner">Live on Pharos Atlantic. Checks only: nothing is sent.</p>
        </div>
        <HowItWorks passValidUntil={PASS_VALID_UNTIL} hasPass={!!pass} shopName={s.name} limit={s.limit} />
      </section>

      <section className="decisions" aria-label="Contract decisions">
        <h2 id="break">Try to break it</h2>
        <div className="breaker-grid">
          {breakers.map((b) => (
            <button key={b.label} className="breaker" disabled={!!busy} onClick={() => run(b.label, b.ctx())}>
              <span className="breaker-label">{busy === b.label ? 'Asking the contract…' : b.label}</span>
              <span className="breaker-hint">{b.hint}</span>
            </button>
          ))}
        </div>

        <div className="log-head">
          <h2>Contract decisions</h2>
          {log.length > 0 && <button className="link" onClick={() => setLog([])}>Clear</button>}
        </div>
        <ol className="log" aria-live="polite">
          {log.length === 0 && <li className="log-empty">Press any button. Each willPay answer from the live contract appears here.</li>}
          {log.map((e) => {
            const proof = e.ok ? (e.title === ACT ? PROOF.approved : undefined) : e.reason ? PROOF[e.reason] : undefined;
            return (
              <li key={e.key} className={`entry ${e.ok ? 'entry-ok' : 'entry-no'}`}>
                <div className="entry-top">
                  <span className="verdict">{e.ok ? 'Approved' : 'Refused'}</span>
                  {e.reason && <code className="rule">{e.reason}</code>}
                  <time className="when num" dateTime={e.at.toISOString()}>{e.at.toLocaleTimeString()}</time>
                </div>
                <div className="entry-title">{e.title} <span className="entry-who">· {e.who}</span></div>
                <p className="entry-msg">{e.message}</p>
                {proof && STEP[proof.id] && (
                  <a className="entry-proof" href={txUrl(STEP[proof.id])} target="_blank" rel="noreferrer">{proof.note} ({proof.id})</a>
                )}
                {e.reason === 'FeeTooHigh' && <span className="entry-proof muted">Covered by the unit tests; not sent on chain</span>}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
