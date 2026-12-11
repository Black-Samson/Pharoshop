import { PayPage } from './pages/PayPage';
import { ShopPage } from './pages/ShopPage';
import { SPONSOR, addrUrl } from './chain';

const REPO = 'https://github.com/Black-Samson/pharoshop';

export function App() {
  const path = window.location.pathname;
  const m = path.match(/^\/(shop|dashboard)\/(\d+)\/?$/);
  const id = m ? BigInt(m[2]) : 1n;
  const isShop = m?.[1] === 'dashboard';
  const here = (shopId: bigint) => `/${isShop ? 'dashboard' : 'shop'}/${shopId}`;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="/shop/1"><img src="/favicon.svg" alt="" width="28" height="28" /><span className="brand-text">PharoShop</span></a>
          <nav className="tabs" aria-label="Shop">
            {[1n, 2n].map((s) => (
              <a key={s.toString()} href={here(s)} aria-current={s === id ? 'page' : undefined}>Shop {s === 1n ? 'A' : 'B'}</a>
            ))}
          </nav>
          <a className="switch" href={isShop ? `/shop/${id}` : `/dashboard/${id}`}>{isShop ? 'Customer view' : 'Shop view'}</a>
        </div>
      </header>
      <main>
        {isShop ? <ShopPage id={id} /> : <PayPage id={id} />}
      </main>
      <footer className="foot">
        Testnet demo on Pharos Atlantic · <a href={addrUrl(SPONSOR)}>PharoShopSponsor</a> · no keys, nothing sent ·{' '}
        <a href={REPO}>source and proof</a>
      </footer>
    </>
  );
}
