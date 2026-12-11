import { PayPage } from './pages/PayPage';
import { ShopPage } from './pages/ShopPage';
import { SPONSOR, addrUrl } from './chain';

const REPO = 'https://github.com/Black-Samson/pharoshop';

export function App() {
  const path = window.location.pathname;
  const shop = path.match(/^\/(shop|dashboard)\/(\d+)\/?$/);
  const id = shop ? BigInt(shop[2]) : 1n;
  const isDashboard = shop?.[1] === 'dashboard';
  return (
    <main>
      <nav className="topnav" aria-label="Pages">
        <a href={`/shop/${id}`} aria-current={!isDashboard ? 'page' : undefined}>Customer pay page</a>
        <a href={`/dashboard/${id}`} aria-current={isDashboard ? 'page' : undefined}>Shop page</a>
        <a href={id === 1n ? '/shop/2' : '/shop/1'}>Switch to Shop {id === 1n ? 'B' : 'A'}</a>
      </nav>
      {isDashboard ? <ShopPage id={id} /> : <PayPage id={id} />}
      <footer>
        <p>
          Testnet demo on Pharos Atlantic. Live reads from{' '}
          <a href={addrUrl(SPONSOR)}>PharoShopSponsor</a>. Nothing on this site holds a key or sends a
          transaction. <a href={REPO}>Source, tests and on-chain proof</a>.
        </p>
      </footer>
    </main>
  );
}
