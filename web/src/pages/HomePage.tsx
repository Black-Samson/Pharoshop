import type { ReactNode } from 'react';
import { ArrowSquare, IconChain, IconCoin, IconReceipt, IconShield } from '../icons';

const REPO = 'https://github.com/Black-Samson/pharoshop';

const TILES: { href: string; title: string; line: string; tone: string; icon: ReactNode }[] = [
  { href: '/shop/1', title: 'Pay', line: 'Activate with Shop A and pay 10 USDC. The shop covers the gas.', tone: 'tile-cobalt', icon: <IconCoin size={28} /> },
  { href: '/shop/1#break', title: 'Try to break it', line: 'Use someone else’s pass, ask for too much gas, call another contract.', tone: 'tile-ink', icon: <IconShield size={28} /> },
  { href: '/proof#who-paid', title: 'Who paid?', line: 'Paste any transaction and see whether the sponsor or the sender paid.', tone: 'tile-yellow', icon: <IconReceipt size={28} /> },
  { href: '/proof', title: 'On-chain proof', line: 'Account B’s control, the boundary cases and the warmup, with receipts.', tone: 'tile-grey', icon: <IconChain size={28} /> },
];

export function HomePage() {
  return (
    <div className="home">
      <section className="hero" aria-labelledby="hero-title">
        <h1 id="hero-title">The shop pays the gas.</h1>
        <p className="hero-line">
          Customers pay a shop in USDC and never need PHRS. A policy contract on Pharos Atlantic decides which payments the shop’s gas vault covers.
        </p>
        <div className="pills">
          <a className="pill pill-solid" href="/shop/1"><span>Try the shop</span><ArrowSquare /></a>
          <a className="pill" href="/proof"><span>See the proof</span><ArrowSquare /></a>
          <a className="pill" href={REPO} target="_blank" rel="noreferrer"><span>GitHub</span><ArrowSquare /></a>
        </div>
      </section>

      <section className="interact" aria-labelledby="interact-title">
        <h2 id="interact-title">Interact</h2>
        <ul className="tiles">
          {TILES.map((t) => (
            <li key={t.title}>
              <a className={`tile ${t.tone}`} href={t.href}>
                <span className="tile-title">{t.title}</span>
                <span className="tile-line">{t.line}</span>
                <span className="tile-icon">{t.icon}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
