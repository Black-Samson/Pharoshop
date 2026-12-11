// Line icons, 24×24, 1.75 stroke, currentColor. Decorative: aria-hidden.
import type { ReactNode } from 'react';

function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const IconHome = (p: { size?: number }) => <Icon {...p}><path d="M4 10.5 12 4l8 6.5V20H4z" /><path d="M10 20v-5h4v5" /></Icon>;
export const IconShop = (p: { size?: number }) => <Icon {...p}><path d="M4 9h16l-1.5-4h-13z" /><path d="M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" /><path d="M5.5 11.5V20h13v-8.5" /><path d="M10 20v-4h4v4" /></Icon>;
export const IconGauge = (p: { size?: number }) => <Icon {...p}><path d="M4 18a8 8 0 1 1 16 0" /><path d="m12 18 4-5" /><path d="M4 20h16" /></Icon>;
export const IconProof = (p: { size?: number }) => <Icon {...p}><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4" /><path d="m10 14 2 2 3.5-4" /></Icon>;
export const IconCode = (p: { size?: number }) => <Icon {...p}><path d="m8 8-4 4 4 4" /><path d="m16 8 4 4-4 4" /><path d="m13.5 5-3 14" /></Icon>;
export const IconCoin = (p: { size?: number }) => <Icon {...p}><circle cx="12" cy="12" r="8" /><path d="M12 7.5v9" /><path d="M14.5 9.5c0-1-1.1-1.7-2.5-1.7s-2.5.7-2.5 1.8 1.1 1.5 2.5 1.8 2.5.8 2.5 1.9-1.1 1.8-2.5 1.8-2.5-.7-2.5-1.7" /></Icon>;
export const IconShield = (p: { size?: number }) => <Icon {...p}><path d="M12 3 5 6v5.5c0 4.2 3 7.8 7 9.5 4-1.7 7-5.3 7-9.5V6z" /><path d="m13 7-2.5 4.5h3L11 16" /></Icon>;
export const IconReceipt = (p: { size?: number }) => <Icon {...p}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6" /><path d="M9 12h6" /><path d="M9 16h3" /></Icon>;
export const IconChain = (p: { size?: number }) => <Icon {...p}><rect x="3" y="9" width="8" height="6" rx="3" /><rect x="13" y="9" width="8" height="6" rx="3" /><path d="M9 12h6" /></Icon>;
export const IconMenu = (p: { size?: number }) => <Icon {...p}><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></Icon>;
export const IconClose = (p: { size?: number }) => <Icon {...p}><path d="m6 6 12 12" /><path d="M18 6 6 18" /></Icon>;

/** Square arrow mark used inside pill buttons. */
export const ArrowSquare = () => (
  <span className="arrow-square" aria-hidden="true">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <path d="M8 16 16 8" /><path d="M9 8h7v7" />
    </svg>
  </span>
);
