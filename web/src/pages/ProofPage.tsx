import { formatEther } from 'viem';
import { addrUrl, short, txUrl } from '../chain';
import proof from '../data/proof-activity.json';
import { WhoPaidBox } from './WhoPaid';

const REPO = 'https://github.com/Black-Samson/pharoshop';
const S = Object.fromEntries(proof.sponsored.map((s) => [s.id, s]));
const phrs = (wei: string | number) => `${formatEther(BigInt(wei))} PHRS`;

const BOUNDARIES: { id: string; what: string; result: string; ok: boolean; paid: string }[] = [
  { id: 'S2', what: 'Identity: stranger C sends with payerData claiming A', result: 'declined', ok: false, paid: 'C' },
  { id: 'S3', what: 'Call isolation: wrong function selector', result: 'declined', ok: false, paid: 'A' },
  { id: 'S4', what: 'Gas cap: gas limit 300,001', result: 'declined', ok: false, paid: 'A' },
  { id: 'S5', what: 'Value: 1 wei attached', result: 'declined', ok: false, paid: 'A' },
  { id: 'S1', what: 'A’s allowed call (baseline)', result: 'approved', ok: true, paid: 'sponsor' },
  { id: 'S6', what: 'App reverts after approval', result: 'approved, app reverted', ok: true, paid: 'sponsor (quota used)' },
];

function Tx({ hash }: { hash: string }) {
  return <a className="num" href={txUrl(hash)} target="_blank" rel="noreferrer">{short(hash)}</a>;
}

export function ProofPage() {
  const control = S.S7;
  return (
    <div className="proof-page">
      <header className="page-head">
        <h1>On-chain proof</h1>
        <p>Every transaction below is confirmed on Pharos Atlantic. Re-check all of them from the chain with <code>npm run verify-proof</code>, no keys needed.</p>
      </header>

      <section className="panel control-panel" aria-labelledby="control-title">
        <h2 id="control-title">Account B control</h2>
        <p>
          Account <a href={addrUrl(proof.accounts.B)}>{short(proof.accounts.B)}</a> sent one clean sponsored transaction, last, after every boundary case.
          It was approved, the sponsor paid, and B’s balance didn’t change.
        </p>
        <p className="control-hash"><a href={txUrl(control.hash)} target="_blank" rel="noreferrer">{control.hash}</a></p>
      </section>

      <section className="panel" aria-labelledby="bound-title">
        <h2 id="bound-title">Boundary cases: real 0x53 through ChallengeSponsor</h2>
        <ul className="onchain">
          {BOUNDARIES.map((b) => (
            <li key={b.id}>
              <div className="onchain-top">
                <span className={b.ok ? 'ok' : 'no'}>{b.result}</span>
                <span className="small">paid by {b.paid}</span>
                <span className="onchain-tx">{b.id} · <Tx hash={S[b.id].hash} /></span>
              </div>
              <div className="small">{b.what}</div>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel" aria-labelledby="ours-title">
        <h2 id="ours-title">PharoShopSponsor decisions</h2>
        <p className="small">
          Our contract <a href={addrUrl(proof.sponsor)}>{short(proof.sponsor)}</a> is deployed but its gas vault isn’t funded, so its willPay answers were recorded by calling it directly.
        </p>
        <ul className="onchain">
          {proof.activity.map((a) => (
            <li key={a.id}>
              <div className="onchain-top">
                <span className={a.outcome === 'approved' ? 'ok' : 'no'}>{a.outcome === 'approved' ? 'approved' : 'refused'}</span>
                {a.reason && <code className="rule">{a.reason}</code>}
                <span className="onchain-tx">{a.id} · <Tx hash={a.hash} /></span>
              </div>
              <div className="small">{a.label}</div>
            </li>
          ))}
        </ul>
      </section>

      {proof.warmup && (
        <section className="panel" aria-labelledby="warm-title">
          <h2 id="warm-title">Official warmup: account C via FaucetSponsor</h2>
          <ul className="onchain">
            {proof.warmup.steps.map((w) => (
              <li key={w.hash}>
                <div className="onchain-top">
                  <span className={w.kind === 'valid' ? 'ok' : 'no'}>{w.kind === 'valid' ? 'approved' : 'refused'}</span>
                  <span className="small">paid by {w.paidBy.startsWith('sponsor') ? 'sponsor' : 'sender'}</span>
                  <span className="onchain-tx"><Tx hash={w.hash} /></span>
                </div>
                <div className="small">
                  {w.kind === 'valid' ? 'Valid sponsored transaction' : 'Intentionally refused'} · gas used {w.gasUsed} · sender balance change {phrs(w.senderDelta)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {proof.edges && (
        <section className="panel" aria-labelledby="edge-title">
          <h2 id="edge-title">Exact edges</h2>
          <p className="small">Free checkPayment calls on PharoShopSponsor, nothing sent. Re-run with <code>npm run verify:edges</code>.</p>
          <ul className="onchain">
            {proof.edges.results.map((e) => (
              <li key={e.name}>
                <div className="onchain-top">
                  <span>{e.name}</span>
                  <span className="onchain-tx">{e.got === 'approved' ? <span className="ok">approved</span> : <code className="rule">{e.got}</code>}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <WhoPaidBox />

      <p className="small">
        Full tables: <a href={`${REPO}/blob/main/SUBMISSION_PROOF.md`}>SUBMISSION_PROOF.md</a> · <a href={`${REPO}/blob/main/proof/FEE_ATTRIBUTION.md`}>fee attribution</a>
      </p>
    </div>
  );
}
