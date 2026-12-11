import { useEffect, useState } from 'react';
import { formatEther } from 'viem';
import QRCode from 'qrcode';
import { readShop, readVault, refusalMessage, short, txUrl, type ShopInfo } from '../chain';
import activityFile from '../data/proof-activity.json';
import { LoadError, RefusalTable } from './common';
import { WhoPaidBox } from './WhoPaid';

const fmt = (wei: bigint, digits = 4) => {
  const n = Number(formatEther(wei)).toFixed(digits);
  return `${digits > 0 ? n.replace(/\.?0+$/, '') : n} PHRS`;
};
const ROLE_OF = Object.fromEntries(Object.entries(activityFile.accounts).map(([r, a]) => [String(a).toLowerCase(), r]));

export function ShopPage({ id }: { id: bigint }) {
  const [shop, setShop] = useState<ShopInfo | null | undefined>(undefined);
  const [vault, setVault] = useState<Awaited<ReturnType<typeof readVault>> | null>(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState<string | null>(null);
  const payUrl = `${window.location.origin}/shop/${id}`;

  useEffect(() => {
    const fail = () => setError('Couldn’t reach Pharos Atlantic. Check your connection and reload.');
    readShop(id).then(setShop).catch(fail);
    readVault().then(setVault).catch(fail);
    QRCode.toDataURL(payUrl, { margin: 1, width: 440, color: { dark: '#1B1F33', light: '#FFFFFF' } }).then(setQr);
  }, [id, payUrl]);

  if (error) return <LoadError message={error} />;
  if (shop === undefined) return <p className="loading">Loading the shop from Pharos Atlantic…</p>;
  if (shop === null) return <LoadError message={refusalMessage('UnknownShop', '')} />;

  const pct = shop.daily === 0n ? 0 : Number((shop.remaining * 1000n) / shop.daily) / 10;
  const perRequest = 200_000n * 1_000_000_000n; // our app's gas limit × 1 gwei
  const activity = activityFile.activity.filter((a) => a.shopId === id.toString());

  return (
    <div className="shop-page">
      <div className="page-head">
        <h1>{shop.name}</h1>
        <p className="small">
          Shop dashboard{shop.paused ? ' · gas-free payments paused' : ''} ·{' '}
          {id === 1n ? <a href="/dashboard/2">Switch to Shop B</a> : <a href="/dashboard/1">Switch to Shop A</a>} ·{' '}
          <a href={`/shop/${id}`}>Customer view</a>
        </p>
      </div>

      <section className="panel">
        <h2>Counter QR code</h2>
        <div className="qr-row">
          {qr && <div className="qr"><img src={qr} alt={`QR code linking to ${payUrl}`} /></div>}
          <p className="small">Customers scan this to open the pay page.<br /><a href={`/shop/${id}`}>{payUrl}</a></p>
        </div>
      </section>

      <section className="panel">
        <h2>Gas budget left today</h2>
        <div className="num">{fmt(shop.remaining)} of {fmt(shop.daily)}</div>
        <div className="meter-bar"><div style={{ width: `${pct}%` }} /></div>
        <p className="small">
          About {(shop.remaining / perRequest).toString()} more sponsored requests today · {shop.limit} per customer per day · resets 00:00 UTC
        </p>
      </section>

      <section className="panel">
        <h2>Gas vault</h2>
        {vault === null ? <p className="small">Reading the vault…</p> : (
          <>
            <div className="num">{fmt(vault.locked)} locked of the {fmt(vault.waterLevel, 0)} required</div>
            <div className="meter-bar vault"><div style={{ width: `${Math.min(100, Number((vault.locked * 1000n) / vault.waterLevel) / 10)}%` }} /></div>
            <p className={vault.ready ? 'ok' : 'no'}>
              {vault.ready ? 'Ready: sponsored payments are live.' : 'Pharos requires every sponsor to lock at least 20 PHRS (refundable). This shop’s vault isn’t funded yet, so the network won’t accept sponsored payments for it.'}
            </p>
            {vault.pendingExit > 0n && <p className="no">A withdrawal of {fmt(vault.pendingExit)} is pending.</p>}
          </>
        )}
      </section>

      <WhoPaidBox />

      <section className="panel">
        <h2>Decisions on chain</h2>
        <p className="small">From our on-chain proof (11 Dec 2026), made by calling the contract directly.</p>
        {activity.length === 0 ? <p className="small">None for this shop.</p> : (
          <ul className="onchain">
            {activity.map((a) => (
              <li key={a.id}>
                <div className="onchain-top">
                  <span className={a.outcome === 'approved' ? 'ok' : 'no'}>{a.outcome === 'approved' ? 'Approved' : 'Refused'}</span>
                  {a.reason && <code className="rule">{a.reason}</code>}
                  <a className="onchain-tx" href={txUrl(a.hash)}>{a.id} · {short(a.hash)}</a>
                </div>
                <div className="small">{a.label} · from {a.from.length <= 5 ? a.from : (ROLE_OF[a.from.toLowerCase()] ?? short(a.from))}</div>
              </li>
            ))}
          </ul>
        )}
        <RefusalTable shopName={shop.name} limit={shop.limit} />
      </section>
    </div>
  );
}
