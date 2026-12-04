import Link from 'next/link';
import type { Metadata } from 'next';
import { getPortfolioValue, getPortfolioValueHistory, getUserHoldings, getUserTransactions } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { tradeBlockedReason } from '@/lib/trade-eligibility';
import { formatCents, formatPct, pctTone, signTone, toneColor } from '@/lib/format';
import LiveMarket from '@/components/next/LiveMarket';
import { getMarketPulse } from '@/lib/market-events';
import ArtistAvatar from '@/components/ArtistAvatar';
import NextStatTile from '@/components/next/NextStatTile';
import PriceChart from '@/components/PriceChart';
import AllocationBreakdown from '@/components/next/AllocationBreakdown';
import TransactionHistory from '@/components/next/TransactionHistory';

export const metadata: Metadata = { title: 'Portfolio' };
export const dynamic = 'force-dynamic';

export default async function NextPortfolioPage() {
  const user = await requireUser();
  const holdings = await getUserHoldings(user.id);
  // Artist and Scout accounts don't trade (lib/account-types.ts); unless they hold something from before, there's no
  // portfolio to show — just say why, and point to their profile.
  const blocked = tradeBlockedReason(user);
  if (blocked && holdings.length === 0) {
    return (
      <div className="next-card p-8 flex flex-col gap-3 max-w-[640px]" data-testid="no-portfolio">
        <h1 className="font-display font-bold text-2xl m-0">No portfolio</h1>
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>{blocked}</p>
        <Link href={`/next/profile/${user.id}`} className="next-btn-ghost self-start text-sm px-4 py-2 rounded-[10px]">View your profile</Link>
      </div>
    );
  }
  const transactions = await getUserTransactions(user.id);
  const portfolio = await getPortfolioValue(user.id);

  const holdingsWithValue = holdings.map((h) => {
    const marketValueCents = h.exitValueCents; // what selling right now would actually net — see getUserHoldings' own comment
    const unrealizedPnlCents = marketValueCents - h.cost_basis_cents;
    const unrealizedPct = h.cost_basis_cents !== 0 ? (unrealizedPnlCents / h.cost_basis_cents) * 100 : 0;
    return { ...h, marketValueCents, unrealizedPnlCents, unrealizedPct };
  });

  const totalUnrealizedPnlCents = holdingsWithValue.reduce((sum, h) => sum + h.unrealizedPnlCents, 0);
  const totalRealizedPnlCents = transactions.reduce((sum, t) => sum + (t.realized_pnl_cents ?? 0), 0);
  const investedValueCents = holdingsWithValue.reduce((sum, h) => sum + h.cost_basis_cents, 0);

  // getPortfolioValueHistory only has a point at each past trade/price
  // event, so it can lag "right now" by however long it's been since the
  // last one — appending the live total here keeps the chart's "current"
  // value and the Daily return stat both true as of this page load, not
  // as of whenever the last event happened to land.
  const rawHistory = await getPortfolioValueHistory(user.id);
  const nowPoint = { recorded_at: new Date().toISOString(), value_cents: portfolio.totalValueCents };
  const valueHistory = [...rawHistory, nowPoint];
  const chartPoints = valueHistory.map((p) => ({ recorded_at: p.recorded_at, value: p.value_cents }));

  const dayAgoCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const dayAgoPoint = [...valueHistory].reverse().find((p) => new Date(p.recorded_at).getTime() <= dayAgoCutoff) ?? valueHistory[0];
  const dailyReturnCents = nowPoint.value_cents - dayAgoPoint.value_cents;
  const dailyReturnPct = dayAgoPoint.value_cents !== 0 ? (dailyReturnCents / dayAgoPoint.value_cents) * 100 : 0;

  let bestPosition: (typeof holdingsWithValue)[number] | null = null;
  let worstPosition: (typeof holdingsWithValue)[number] | null = null;
  for (const h of holdingsWithValue) {
    if (!bestPosition || h.unrealizedPct > bestPosition.unrealizedPct) bestPosition = h;
    if (!worstPosition || h.unrealizedPct < worstPosition.unrealizedPct) worstPosition = h;
  }

  type Stat = { label: string; value: string; valueTone?: 'up' | 'down'; delta?: string; deltaTone?: 'up' | 'down' };
  const stats: Stat[] = [
    { label: 'Portfolio value', value: formatCents(portfolio.totalValueCents) },
    { label: 'Cash balance', value: formatCents(user.next_credits_cents) },
    { label: 'Invested value', value: formatCents(investedValueCents) },
    {
      label: 'Total return',
      value: formatPct(portfolio.totalReturnPct),
      delta: formatCents(portfolio.totalReturnCents),
      deltaTone: signTone(portfolio.totalReturnCents),
    },
    {
      label: 'Daily return',
      value: formatPct(dailyReturnPct),
      delta: formatCents(dailyReturnCents),
      deltaTone: signTone(dailyReturnCents),
    },
    {
      label: 'Unrealized P&L',
      value: formatCents(totalUnrealizedPnlCents),
      valueTone: signTone(totalUnrealizedPnlCents),
    },
    {
      label: 'Realized P&L',
      value: formatCents(totalRealizedPnlCents),
      valueTone: signTone(totalRealizedPnlCents),
    },
    ...(bestPosition
      ? [{
          label: holdingsWithValue.length > 1 ? 'Best performer' : 'Your position',
          value: bestPosition.artist_name,
          delta: formatPct(bestPosition.unrealizedPct),
          deltaTone: signTone(bestPosition.unrealizedPct),
        }]
      : []),
    ...(worstPosition && holdingsWithValue.length > 1      // with one holding, "best" and "worst" are the same
      ? [{
          label: 'Worst performer',
          value: worstPosition.artist_name,
          delta: formatPct(worstPosition.unrealizedPct),
          deltaTone: signTone(worstPosition.unrealizedPct),
        }]
      : []),
  ];

  // On a phone: the total in big type with its change, the chart, Cash and Invested, then Holdings — the full stat
  // grid, allocation and history follow below (CSS order); from sm up, the page as before.
  return (
    <div className="flex flex-col gap-6 sm:gap-8">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="font-display font-bold text-[26px] sm:text-[34px] m-0 tracking-[-0.01em]">Your Portfolio</h1>
          <p className="mt-1 mb-0 text-[13px] sm:text-sm" style={{ color: 'var(--text-faint)' }}>Paper trading — NEXT Credits have no real monetary value.</p>
          <div className="mt-1.5"><LiveMarket initialFingerprint={(await getMarketPulse()).fingerprint} intervalMs={Number(process.env.NEXT_MARKET_POLL_MS) || 7000} /></div>
        </div>
        <Link href={`/next/profile/${user.id}`} className="next-btn-ghost text-sm px-4 py-2 rounded-[10px] hidden sm:inline-flex">View your profile</Link>
      </div>

      <div className="sm:hidden flex flex-col gap-4" data-testid="portfolio-summary">
        <div>
          <div className="text-[11px] tracking-[0.08em]" style={{ color: 'var(--text-faint)' }}>TOTAL VALUE</div>
          <div className="num font-semibold text-[36px] leading-tight tracking-[-0.02em]">{formatCents(portfolio.totalValueCents)}</div>
          <div className="num text-[13px]" style={{ color: toneColor(pctTone(portfolio.totalReturnCents)) }}>
            {portfolio.totalReturnCents > 0 ? '+' : ''}{formatCents(portfolio.totalReturnCents)} ({formatPct(portfolio.totalReturnPct)}) all time
            <span style={{ color: 'var(--text-faint)' }}> · </span>
            <span style={{ color: toneColor(pctTone(dailyReturnCents)) }}>{dailyReturnCents > 0 ? '+' : ''}{formatCents(dailyReturnCents)} today</span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="next-card px-3.5 py-3 !rounded-[14px]">
            <div className="text-[12px]" style={{ color: 'var(--text-faint)' }}>Cash</div>
            <div className="num font-semibold text-[17px] mt-0.5">{formatCents(user.next_credits_cents)}</div>
          </div>
          <div className="next-card px-3.5 py-3 !rounded-[14px]">
            <div className="text-[12px]" style={{ color: 'var(--text-faint)' }}>Invested</div>
            <div className="num font-semibold text-[17px] mt-0.5">{formatCents(investedValueCents)}</div>
          </div>
        </div>
      </div>

      <div
        className="order-2 sm:order-none grid grid-cols-2 lg:grid-cols-3 gap-px rounded-2xl overflow-hidden border"
        style={{ background: 'var(--border-soft)', borderColor: 'var(--border-soft)' }}
      >
        {stats.map((s) => <NextStatTile key={s.label} {...s} />)}
      </div>

      {transactions.length > 0 && (
        <div className="next-card p-4 sm:p-6">
          <PriceChart points={chartPoints} format="cents" minSpanPct={4} />
        </div>
      )}

      {holdingsWithValue.length > 0 && (
        <div className="order-2 sm:order-none"><AllocationBreakdown holdings={holdingsWithValue} totalValueCents={portfolio.totalValueCents} /></div>
      )}

      <div className="order-1 sm:order-none flex flex-col gap-3">
        <h2 className="font-display font-bold text-lg m-0">Holdings</h2>
        {holdingsWithValue.length === 0 && (
          <div className="next-card text-center py-10">
            <p className="m-0" style={{ color: 'var(--text-muted)' }}>No positions yet.</p>
            <p className="mt-1.5 mb-0 text-sm" style={{ color: 'var(--text-faint)' }}>
              Every account starts with {formatCents(user.next_credits_cents)} in virtual NEXT Credits — no real money, ever. Back your first artist to see your portfolio come to life here.
            </p>
            <Link href="/next" className="next-btn-primary mt-4 inline-flex px-5 py-2.5 rounded-[10px] text-sm">Browse NEXT</Link>
          </div>
        )}
        <div className="flex flex-col gap-2.5">
          {holdingsWithValue.map((h) => {
            const up = h.unrealizedPnlCents >= 0;
            return (
              <Link key={h.id} href={`/next/artists/${h.artist_id}`} className="next-card next-card-hover flex flex-col gap-1.5 px-4 sm:px-5 py-3.5 sm:py-4">
                <div className="flex items-center gap-4">
                  <ArtistAvatar name={h.artist_name} photoUrl={h.artist_photo_url} />
                  <div className="min-w-0 flex-1">
                    <div className="font-display font-semibold truncate">{h.artist_name}</div>
                    <div className="num text-sm" style={{ color: 'var(--text-muted)' }}>{h.shares.toFixed(4)} shares</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="num font-semibold">{formatCents(h.marketValueCents)}</div>
                    <div className="num text-xs sm:text-sm font-medium" style={{ color: up ? 'var(--up)' : 'var(--down)' }}>
                      {up ? '+' : ''}{formatCents(h.unrealizedPnlCents)} ({up ? '+' : ''}{h.unrealizedPct.toFixed(2)}%)
                    </div>
                  </div>
                </div>
                <div className="num text-xs pl-[72px]" style={{ color: 'var(--text-faint)' }}>
                  Avg: {formatCents(h.cost_basis_cents / h.shares)} · Current: {formatCents(h.price_cents)}
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      {transactions.length > 0 && <div className="order-2 sm:order-none"><TransactionHistory transactions={transactions} /></div>}
    </div>
  );
}
