import { useEffect, useState, type ReactNode } from 'react';
import { HomePage } from './pages/HomePage';
import { PayPage } from './pages/PayPage';
import { ProofPage } from './pages/ProofPage';
import { ShopPage } from './pages/ShopPage';
import { SPONSOR, addrUrl } from './chain';
import { IconClose, IconCode, IconGauge, IconHome, IconMenu, IconProof, IconShop } from './icons';

export const REPO = 'https://github.com/Black-Samson/pharoshop';

type Route = { page: 'home' } | { page: 'shop'; id: bigint } | { page: 'dashboard'; id: bigint } | { page: 'proof' };

function route(path: string): Route {
  const m = path.match(/^\/(shop|dashboard)\/(\d+)\/?$/);
  if (m) return { page: m[1] as 'shop' | 'dashboard', id: BigInt(m[2]) };
  if (/^\/proof\/?$/.test(path)) return { page: 'proof' };
  return { page: 'home' };
}

/** Scroll to #anchor once it exists (sections load their data first). */
function useHashScroll() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    let tries = 0;
    const t = window.setInterval(() => {
      const el = document.getElementById(id);
      if (el || ++tries > 50) {
        window.clearInterval(t);
        el?.scrollIntoView({ block: 'start' });
      }
    }, 100);
    return () => window.clearInterval(t);
  }, []);
}

const NAV: { href: string; label: string; icon: ReactNode; match: (r: Route) => boolean; external?: boolean }[] = [
  { href: '/', label: 'Home', icon: <IconHome />, match: (r) => r.page === 'home' },
  { href: '/shop/1', label: 'Shop A', icon: <IconShop />, match: (r) => r.page === 'shop' && r.id === 1n },
  { href: '/shop/2', label: 'Shop B', icon: <IconShop />, match: (r) => r.page === 'shop' && r.id === 2n },
  { href: '/dashboard/1', label: 'Shop dashboard', icon: <IconGauge />, match: (r) => r.page === 'dashboard' },
  { href: '/proof', label: 'Proof', icon: <IconProof />, match: (r) => r.page === 'proof' },
  { href: REPO, label: 'GitHub', icon: <IconCode />, match: () => false, external: true },
];

function Brand() {
  return (
    <a className="brand" href="/">
      <img src="/favicon.svg" alt="" width="32" height="32" />
      <span>PharoShop</span>
    </a>
  );
}

function NavLinks({ r }: { r: Route }) {
  return (
    <ul className="nav-list">
      {NAV.map((n) => (
        <li key={n.label}>
          <a href={n.href} aria-current={n.match(r) ? 'page' : undefined} {...(n.external ? { target: '_blank', rel: 'noreferrer' } : {})}>
            {n.icon}<span>{n.label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Status() {
  return (
    <div className="status">
      <span className="status-dot" aria-hidden="true" />
      <span>Atlantic Testnet · checks only</span>
    </div>
  );
}

function Footer() {
  const cols: { title: string; links: [string, string][] }[] = [
    { title: 'Build', links: [['GitHub', REPO], ['README', `${REPO}#readme`], ['SDK', `${REPO}#reuse-it`]] },
    { title: 'Proof', links: [['Proof page', '/proof'], ['SUBMISSION_PROOF.md', `${REPO}/blob/main/SUBMISSION_PROOF.md`], ['Explorer', addrUrl(SPONSOR)]] },
    { title: 'Pharos', links: [['Docs', 'https://docs.pharos.xyz'], ['Discord', 'https://discord.com/invite/pharos']] },
  ];
  return (
    <footer className="site-foot">
      <div className="foot-cols">
        {cols.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2>{c.title}</h2>
            <ul>{c.links.map(([label, href]) => <li key={label}><a href={href}>{label}</a></li>)}</ul>
          </nav>
        ))}
      </div>
      <p className="foot-note">
        PharoShop is an independent community project built on Pharos Atlantic Testnet. It is not an official Pharos product.
        Testnet only, no real funds. This site holds no keys and sends nothing.
      </p>
    </footer>
  );
}

export function App() {
  const r = route(window.location.pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  useHashScroll();

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Site">
        <Brand />
        <nav aria-label="Main"><NavLinks r={r} /></nav>
        <Status />
      </aside>

      <header className="mobilebar">
        <Brand />
        <button className="menu-btn" aria-expanded={menuOpen} aria-controls="mobile-nav" onClick={() => setMenuOpen((o) => !o)}>
          {menuOpen ? <IconClose /> : <IconMenu />}<span>Menu</span>
        </button>
      </header>
      {menuOpen && (
        <nav id="mobile-nav" className="mobile-nav" aria-label="Main">
          <NavLinks r={r} />
          <Status />
        </nav>
      )}

      <div className="content">
        <main>
          {r.page === 'home' && <HomePage />}
          {r.page === 'shop' && <PayPage id={r.id} />}
          {r.page === 'dashboard' && <ShopPage id={r.id} />}
          {r.page === 'proof' && <ProofPage />}
        </main>
        <Footer />
      </div>
    </div>
  );
}
