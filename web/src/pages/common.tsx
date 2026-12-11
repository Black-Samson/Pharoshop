import { refusalMessage, type Refusal } from '../chain';

export function Explained({ outcome, shopName, limit }: { outcome: { ok: boolean; reason: Refusal | null }; shopName: string; limit: number }) {
  if (outcome.ok) {
    return (
      <div className="result" role="status">
        <strong>The shop would pay the gas for this.</strong>
        <span className="code">Approved by the live contract (check only, not sent)</span>
      </div>
    );
  }
  return (
    <div className="result refused" role="alert">
      <strong>
        {outcome.reason ? refusalMessage(outcome.reason, shopName, limit) : 'Couldn’t reach Pharos Atlantic. Check your connection and try again.'}
      </strong>
      {outcome.reason && <span className="code">Refused by the live contract: {outcome.reason}</span>}
    </div>
  );
}

export function NotSentNotice() {
  return (
    <div className="notice">
      <strong>Check only: nothing is sent.</strong> The buttons ask the deployed contract the same
      question the Pharos network asks before a sponsored payment (<code>checkPayment</code>, free), and
      show its real answer. We don’t send because this shop’s gas vault isn’t funded yet: the network
      only accepts sponsored transactions for a sponsor holding at least 20 PHRS, so a sent request would
      be turned away. Real sponsored transactions (through the organizers’ ChallengeSponsor) and this
      contract’s on-chain decisions are in our{' '}
      <a href="https://github.com/Black-Samson/pharoshop#on-chain-proof-atlantic-11-dec-2026">on-chain proof</a>.
    </div>
  );
}

export function LoadError({ message }: { message: string }) {
  return <div className="result refused" role="alert"><strong>{message}</strong></div>;
}

const SEEN_ON_CHAIN = new Set(['BadVoucher', 'TargetNotAllowed', 'GasLimitTooHigh', 'ShopBudgetExhausted']);
const ALL: Refusal[] = [
  'NotSender', 'WrongChain', 'NotSingleCall', 'TargetNotAllowed', 'ValueNotAllowed', 'SelectorNotAllowed',
  'MalformedCall', 'AlreadyActivated', 'NotActivated', 'UnknownShop', 'ShopPaused', 'BadVoucher',
  'VoucherExpired', 'CustomerRevoked', 'GasLimitTooHigh', 'FeeTooHigh', 'DailyLimitReached', 'ShopBudgetExhausted',
];

export function RefusalTable({ shopName, limit }: { shopName: string; limit: number }) {
  return (
    <details>
      <summary>What the customer sees for each refusal</summary>
      <table>
        <thead><tr><th>Contract reason</th><th>Message</th></tr></thead>
        <tbody>
          {ALL.map((r) => (
            <tr key={r}>
              <td>{r}{SEEN_ON_CHAIN.has(r) && <span className="small"> (refused on chain in our proof)</span>}</td>
              <td>{refusalMessage(r, shopName, limit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
