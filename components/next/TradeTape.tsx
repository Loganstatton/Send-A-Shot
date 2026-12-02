import { formatCents, timeAgo } from '@/lib/format';
import type { TapeTrade } from '@/lib/market-events';

// The public trade tape (Phase 2): every trade on this artist, newest first, ANONYMOUS by design — the
// rows it reads (next_market_events) hold no user id or name. Re-renders when the market moves.
export default function TradeTape({ trades }: { trades: TapeTrade[] }) {
  return (
    <div className="next-card p-6" data-testid="trade-tape">
      <h2 className="font-display font-bold text-[17px] m-0 mb-1">Trades</h2>
      <p className="m-0 mb-3 text-[11.5px]" style={{ color: 'var(--text-faint)' }}>Every trade with the NEXT market maker. Players aren&apos;t named.</p>
      {trades.length === 0 ? (
        <p className="m-0 text-[13px]" style={{ color: 'var(--text-faint)' }}>No trades yet — be the first to back this artist.</p>
      ) : (
        <ul className="m-0 p-0 list-none flex flex-col">
          {trades.map((t, i) => (
            <li key={t.seq} className="flex items-center justify-between gap-3 py-2 text-[13px]" style={{ borderTop: i > 0 ? '1px solid var(--border-soft)' : undefined }}>
              <span className="min-w-0">
                <span className="px-2 py-[3px] rounded-full text-[11px] font-semibold mr-2"
                  style={t.side === 'buy' ? { background: 'var(--ember-dim)', color: 'var(--ember)' } : { background: 'var(--down-dim)', color: 'var(--down)' }}>
                  {t.side === 'buy' ? 'Buy' : 'Sell'}
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  A player {t.side === 'buy' ? 'bought' : 'sold'} <span className="num" style={{ color: 'var(--text)' }}>{formatCents(t.creditsCents)}</span>
                  {t.fillPriceCents != null && <> at <span className="num" style={{ color: 'var(--text)' }}>{formatCents(t.fillPriceCents)}</span></>}
                </span>
              </span>
              <span className="text-[11.5px] shrink-0" style={{ color: 'var(--text-faint)' }}>{timeAgo(t.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
