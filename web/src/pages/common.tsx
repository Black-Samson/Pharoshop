import { refusalMessage, SPONSOR, addrUrl, type Refusal } from '../chain';

const PROOF_URL = 'https://github.com/Black-Samson/pharoshop#on-chain-proof-atlantic-11-dec-2026';

export function LoadError({ message }: { message: string }) {
  return <div className="load-error" role="alert">{message}</div>;
}

export function HowItWorks({ passValidUntil, hasPass, shopName, limit }: { passValidUntil: Date; hasPass: boolean; shopName: string; limit: number }) {
  return (
    <details className="drawer">
      <summary>How this works</summary>
      <div className="drawer-body">
        <p>
          The shop gives each customer a signed pass. Before a sponsored payment, the Pharos network asks the
          shop’s contract, <a href={addrUrl(SPONSOR)}>PharoShopSponsor</a>, whether it will pay the gas
          (<code>willPay</code>). It runs 12 checks: pass, target, gas, value, fee, daily limits and the shop’s budget.
        </p>
        <p>
          Every button here asks the deployed contract the same question through its free read-only twin,{' '}
          <code>checkPayment</code>, from the customer’s address, and logs the real answer.
        </p>
        <p>
          Nothing is sent. This contract’s gas vault isn’t funded (the network needs 20 PHRS locked), so a real
          request would be turned away, and sending would use real quota. Real sponsored transactions are in
          our <a href={PROOF_URL}>on-chain proof</a>.
        </p>
        <p>{hasPass ? `This wallet’s pass is valid until ${passValidUntil.toLocaleDateString()}.` : 'This wallet has no pass from this shop, so the contract refuses it.'}</p>
        <RefusalTable shopName={shopName} limit={limit} />
      </div>
    </details>
  );
}

const SEEN_ON_CHAIN = new Set(['BadVoucher', 'TargetNotAllowed', 'GasLimitTooHigh', 'ShopBudgetExhausted']);
const ALL: Refusal[] = [
  'NotSender', 'WrongChain', 'NotSingleCall', 'TargetNotAllowed', 'ValueNotAllowed', 'SelectorNotAllowed',
  'MalformedCall', 'AlreadyActivated', 'NotActivated', 'UnknownShop', 'ShopPaused', 'BadVoucher',
  'VoucherExpired', 'CustomerRevoked', 'GasLimitTooHigh', 'FeeTooHigh', 'DailyLimitReached', 'ShopBudgetExhausted',
];

export function RefusalTable({ shopName, limit }: { shopName: string; limit: number }) {
  return (
    <details className="drawer drawer-inner">
      <summary>Every refusal and what the customer sees</summary>
      <table>
        <thead><tr><th>Reason</th><th>Message</th></tr></thead>
        <tbody>
          {ALL.map((r) => (
            <tr key={r}>
              <td><code className="rule">{r}</code>{SEEN_ON_CHAIN.has(r) && <span className="tag">on chain</span>}</td>
              <td>{refusalMessage(r, shopName, limit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
