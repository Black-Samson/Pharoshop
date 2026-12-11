import { useState, type FormEvent } from 'react';
import { formatEther, formatGwei } from 'viem';
import { addrUrl, knownName, short, txUrl, whoPaid, type WhoPaid as Result } from '../chain';
import proofFile from '../data/proof-activity.json';

const ROLE_OF: Record<string, string> = Object.fromEntries(Object.entries(proofFile.accounts).map(([r, a]) => [String(a).toLowerCase(), r]));
const STEP = Object.fromEntries(proofFile.sponsored.map((s) => [s.id, s.hash]));
const EXAMPLES = [
  { label: 'B’s control (S7)', hash: STEP.S7 },
  { label: 'A declined 0x53 (S5)', hash: STEP.S5 },
];

const phrs = (wei: bigint) => `${formatEther(wei)} PHRS`;
const who = (a: string) => {
  const role = ROLE_OF[a.toLowerCase()];
  const name = knownName(a);
  return `${short(a)}${role ? ` (account ${role})` : name ? ` (${name})` : ''}`;
};

export function WhoPaidBox() {
  const [hash, setHash] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);

  async function look(h: string) {
    const clean = h.trim();
    setHash(clean);
    setRes(null);
    setError(null);
    if (!/^0x[0-9a-fA-F]{64}$/.test(clean)) { setError('That isn’t a transaction hash. It starts with 0x and has 64 more characters.'); return; }
    setBusy(true);
    try {
      const r = await whoPaid(clean);
      if (r) setRes(r);
      else setError('No confirmed transaction with this hash on Pharos Atlantic.');
    } catch {
      setError('Couldn’t reach Pharos Atlantic. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => { e.preventDefault(); look(hash); };

  return (
    <section className="panel" id="who-paid">
      <h2>Who paid?</h2>
      <p className="small">Paste any Atlantic transaction hash. The answer comes from its receipt and the sender’s balance just before and after.</p>
      <form className="whopaid-form" onSubmit={submit}>
        <label className="sr-only" htmlFor="whopaid-hash">Transaction hash</label>
        <input id="whopaid-hash" value={hash} onChange={(e) => setHash(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" />
        <button className="btn" type="submit" disabled={busy}>{busy ? 'Reading…' : 'Check'}</button>
      </form>
      <p className="small">
        Try:{' '}
        {EXAMPLES.map((x, i) => (
          <span key={x.label}>{i > 0 && ' · '}<button className="link" type="button" onClick={() => look(x.hash)}>{x.label}</button></span>
        ))}
      </p>

      {error && <div className="load-error" role="alert">{error}</div>}
      {res && (
        <div className={`verdict-box ${res.paidBy}`} role="status">
          <strong>
            {res.paidBy === 'sponsor' && `The sponsor paid the gas: ${knownName(res.payer) ?? short(res.payer)}.`}
            {res.paidBy === 'sender' && (res.sponsored ? 'The sender paid: the sponsor declined it.' : 'The sender paid its own gas (a normal transaction).')}
            {res.paidBy === 'unclear' && 'Unclear: the sender’s balance also changed for another reason in this block.'}
          </strong>
          {res.paidBy === 'sponsor' && res.status === 'reverted' && (
            <p className="small">The sponsor approved it, then the app call reverted. The sponsor still paid and the quota was used (expected protocol behaviour).</p>
          )}
          <dl>
            <dt>Sender</dt><dd><a href={addrUrl(res.sender)}>{who(res.sender)}</a></dd>
            <dt>Payer named</dt><dd>{res.sponsored ? <a href={addrUrl(res.payer)}>{who(res.payer)}</a> : 'none (not a sponsored 0x53 transaction)'}</dd>
            <dt>Status</dt><dd>{res.status === 'success' ? 'success' : 'reverted (status 0)'} · block {res.block.toString()}</dd>
            <dt>Gas fee</dt><dd className="num">{res.gasUsed.toString()} gas × {formatGwei(res.price)} gwei = {phrs(res.fee)}</dd>
            <dt>Sender balance change</dt><dd className="num">{phrs(res.senderDelta)}</dd>
          </dl>
          <a href={txUrl(res.hash)} target="_blank" rel="noreferrer">Open on the explorer</a>
        </div>
      )}
    </section>
  );
}
