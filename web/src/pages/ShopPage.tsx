import { useEffect, useState } from 'react';
import { formatEther } from 'viem';
import QRCode from 'qrcode';
import { readShop, readVault, refusalMessage, short, txUrl, type ShopInfo } from '../chain';
import activityFile from '../data/proof-activity.json';
import { LoadError, RefusalTable } from './common';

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
  if (shop === undefined) return <p>Loading the shop from Pharos Atlantic…</p>;
  if (shop === null) return <p>{refusalMessage('UnknownShop', '')}</p>;

  const pct = shop.daily === 0n ? 0 : Number((shop.remaining * 1000n) / shop.daily) / 10;
  const perRequest = 200_000n * 1_000_000_000n; // our app's gas limit × 1 gwei
  const activity = activityFile.activity.filter((a) => a.shopId === id.toString());

  return (
    <>
      <h1>{shop.name}</h1>
      <p className="small">Shop page · shop {id.toString()}{shop.paused ? ' · gas-free payments paused' : ''}</p>

      <h2>Counter QR code</h2>
      <p>Customers scan this to open the pay page for {shop.name}.</p>
      {qr && <div className="qr"><img src={qr} alt={`QR code linking to ${payUrl}`} /></div>}
      <p className="small"><a href={`/shop/${id}`}>{payUrl}</a></p>

      <h2>Gas budget left today</h2>
      <div className="meter">
        <span className="num">{fmt(shop.remaining)} of {fmt(shop.daily)} left</span>
        <div className="bar green"><div style={{ width: `${pct}%` }} /></div>
        <p className="small">
          Enough for about {(shop.remaining / perRequest).toString()} more sponsored requests today (each reserves up to {fmt(perRequest)}).
          Each customer gets {shop.limit} per day. Resets at 00:00 UTC.
        </p>
      </div>

      <h2>Gas vault</h2>
      {vault === null ? <p>Reading the vault…</p> : (
        <div className="meter">
          <span className="num">{fmt(vault.locked)} locked of the {fmt(vault.waterLevel, 0)} the network requires</span>
          <div className="bar"><div style={{ width: `${Math.min(100, Number((vault.locked * 1000n) / vault.waterLevel) / 10)}%` }} /></div>
          <p className={vault.ready ? 'ok' : 'no'}>
            {vault.ready ? 'Ready: the network will route sponsored payments to this shop.' : 'Not funded yet: the network won’t route sponsored payments here until the vault holds the required amount.'}
          </p>
          {vault.pendingExit > 0n && <p className="no">A withdrawal of {fmt(vault.pendingExit)} is pending.</p>}
        </div>
      )}

      <h2>Sponsor decisions on chain</h2>
      <p className="small">
        No customer payments yet, because the vault isn’t funded. These are this shop’s decisions from our on-chain
        proof (11 Dec 2026), made by calling the contract directly.
      </p>
      {activity.length === 0 ? <p>None for this shop.</p> : (
        <table>
          <thead><tr><th>Request</th><th>Decision</th><th>Tx</th></tr></thead>
          <tbody>
            {activity.map((a) => (
              <tr key={a.id}>
                <td>{a.label}<span className="small"> · from {a.from.length <= 5 ? a.from : (ROLE_OF[a.from.toLowerCase()] ?? short(a.from))}</span></td>
                <td className={a.outcome === 'approved' ? 'ok' : 'no'}>{a.outcome === 'approved' ? 'Approved' : a.reason}</td>
                <td><a href={txUrl(a.hash)}>{short(a.hash)}</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Messages your customers see</h2>
      <RefusalTable shopName={shop.name} limit={shop.limit} />
    </>
  );
}
