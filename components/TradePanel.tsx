'use client';
import { useRouter } from 'next/navigation';
import { haptic } from '@/lib/native-app';
import { useEffect, useRef, useState } from 'react';
import { formatCents } from '@/lib/format';
import {
  BUY_FEE_BPS, DEFAULT_DEPTH_CENTS, MIN_BUY_CENTS, SELL_ALL_SENTINEL_CENTS, askPriceCents, bidPriceCents, priceImpactPct,
  quoteBuyWithFee, quoteSell, sharesForSellCredits,
} from '@/lib/next-market';
import { track } from '@/lib/track';
import FoundingReveal from '@/components/next/FoundingReveal';
import type { FoundingCardData } from '@/lib/founding-card';

const PRESETS_BUY = [25, 50, 100, 500];

export default function TradePanel({
  artistId,
  artistName,
  priceCents,
  ownedShares,
  costBasisCents,
  creditsCents,
  volumeCents24h,
  recentBackerCount24h,
  feedReferralEventId,
  depthCents = DEFAULT_DEPTH_CENTS,
  reserveCents,
  halted = false,
  delisted = false,
  sellOnlyNote,
}: {
  artistId: number;
  artistName: string;
  priceCents: number;
  ownedShares: number;
  costBasisCents: number;
  creditsCents: number;
  volumeCents24h: number;
  recentBackerCount24h: number;
  // Set when this page was opened from a NEXT Feed card (see the ?ref=feed
  // query param FeedCard.tsx adds) — passed straight through to the trade
  // route so a completed trade can be attributed back to it, purely for
  // analytics (feed_trade_completed). Never affects trade execution.
  feedReferralEventId?: number;
  // The artist's market maker (Phase 1): its depth, the reserve backing every holder, and whether trading
  // is paused for a market check.
  depthCents?: number;
  reserveCents?: number;
  halted?: boolean;
  // Taken off NEXT: no new buys; a holder can still sell out.
  delisted?: boolean;
  // This player can't buy (an Artist or Scout account — lib/account-types.ts) but still holds shares to sell.
  sellOnlyNote?: string;
}) {
  const router = useRouter();
  const sellOnly = delisted || Boolean(sellOnlyNote);
  const [mode, setMode] = useState<'buy' | 'sell'>(sellOnly ? 'sell' : 'buy');
  const [dollars, setDollars] = useState('100');
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Set when this buy was the player's first of the artist: plays the Founding Believer reveal.
  const [reveal, setReveal] = useState<FoundingCardData | null>(null);
  // Generated once per distinct trade attempt (when the confirm screen
  // opens), not per click of "Confirm" — so a retried/duplicated request
  // for the SAME attempt (double-click, a flaky network requiring
  // resubmission) rides the same key and the server returns the original
  // result instead of trading twice. A new key is only drawn the next time
  // startConfirm() runs — i.e. the next genuinely new trade.
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  // Set only by "Sell all" / sell-mode MAX — see SELL_ALL_SENTINEL_CENTS'
  // own comment for why full liquidation is submitted as an oversized
  // amount rather than the (approximate, display-only) dollars figure.
  // Cleared the moment the user types a different amount or picks a
  // preset, so it never silently outlives the action that set it.
  const [sellAllIntent, setSellAllIntent] = useState(false);
  // Phase 2: the page re-renders when the market moves. If that happens while the confirm screen is open,
  // go back to the review with a note, so nobody confirms numbers that are no longer current.
  const [priceMoved, setPriceMoved] = useState(false);
  const confirmPrice = useRef<number | null>(null);
  // On a phone the panel opens as a bottom sheet from a Buy or Sell button (components/next/TradeDock) — start in
  // the mode that was tapped.
  useEffect(() => {
    const onMode = (e: Event) => {
      const m = (e as CustomEvent).detail;
      if (m !== 'buy' && m !== 'sell') return;
      if (m === 'buy' && sellOnly) return;
      setMode(m);
      setConfirming(false);
      setError(null);
      setSellAllIntent(false);
    };
    window.addEventListener('next:trade-mode', onMode);
    return () => window.removeEventListener('next:trade-mode', onMode);
  }, [sellOnly]);
  useEffect(() => {
    if (confirming && confirmPrice.current != null && priceCents !== confirmPrice.current) {
      setConfirming(false);
      setPriceMoved(true);
    }
  }, [priceCents, confirming]);

  // What selling the whole position right now would actually net, not the
  // raw quote — priceCents can still be inflated by this same trader's own
  // last buy, and a same-size sell mostly reverses that (see quoteSell's
  // own comment). Using the raw quote here is exactly the bug where a buy
  // instantly shows a paper gain that evaporates the moment you sell.
  const marketValueCents = ownedShares > 0 ? quoteSell(priceCents, ownedShares, depthCents).proceedsCents : 0;
  const unrealizedPnlCents = marketValueCents - costBasisCents;

  const amountCents = Math.round((Number(dollars) || 0) * 100);
  const hasAmount = amountCents > 0;
  // The preview uses the exact same fill math as the server (lib/next-market.ts), so it matches the fill
  // for the current price; it can only differ if someone else trades first.
  // Purchases: the 0.5% fee comes off first; the rest moves along the curve (exactly as the server fills).
  const buyQuote = mode === 'buy' && hasAmount ? quoteBuyWithFee(priceCents, amountCents, depthCents) : null;
  const sellShares = mode === 'sell' && hasAmount ? Math.min(sharesForSellCredits(priceCents, amountCents, depthCents), ownedShares || Infinity) : 0;
  const sellQuote = mode === 'sell' && hasAmount ? quoteSell(priceCents, sellAllIntent ? ownedShares : sellShares, depthCents) : null;
  // Average price per share actually paid (fee included) or received.
  const averagePaidCents = buyQuote ? buyQuote.effectiveCents : sellQuote?.executionCents ?? priceCents;
  // Quotes for a standard 100-Credit trade, from the same curve.
  const ask100 = askPriceCents(priceCents, 10_000, depthCents);
  const bid100 = bidPriceCents(priceCents, 10_000, depthCents);
  const belowMinimum = mode === 'buy' && hasAmount && amountCents < MIN_BUY_CENTS;
  const postTradePriceCents = buyQuote?.postPriceCents ?? sellQuote?.postPriceCents ?? priceCents;
  const estimatedShares = buyQuote?.shares ?? sellShares;
  const creditsAfterCents = mode === 'buy' ? creditsCents - amountCents : creditsCents + (sellQuote?.proceedsCents ?? 0);
  // Sell-all bypasses the (approximate) amountCents/executionCents estimate
  // entirely — it's exact, not "approximately" like a partial sell.
  const previewShares = mode === 'sell' && sellAllIntent ? ownedShares : estimatedShares;
  const submittedCreditsAmountCents = mode === 'sell' && sellAllIntent ? SELL_ALL_SENTINEL_CENTS : amountCents;

  // A buy genuinely can't partial-fill past your balance — the server hard
  // -rejects it (see executeTrade) — so this needs to actually block
  // submission, not just show an error after the round trip. A sell that
  // asks for more than you own is different: the server caps it to
  // "sell everything you have" and fills it, which is worth explaining
  // (below) rather than blocking outright.
  const overBalance = mode === 'buy' && hasAmount && amountCents > creditsCents;
  const overOwned = mode === 'sell' && hasAmount && amountCents > marketValueCents;
  const canSubmit = hasAmount && !overBalance && !belowMinimum && !halted && !(sellOnly && mode === 'buy') && (mode === 'buy' || ownedShares > 0);

  function resetAfterAction() {
    setConfirming(false);
    setError(null);
  }

  function startConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSuccess(null);
    setPriceMoved(false);
    confirmPrice.current = priceCents;
    setConfirming(true);
    setIdempotencyKey(crypto.randomUUID());
    if (mode === 'buy') track('buy_started', { artistId, amountCents });
  }

  async function confirmTrade() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/next/artists/${artistId}/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: mode, credits_amount_cents: submittedCreditsAmountCents, idempotencyKey,
          // the price this player was shown: the server refuses the fill if the market moved >2% against them
          quotedPriceCents: priceCents,
          ...(feedReferralEventId != null ? { referralSource: 'feed', referralFeedEventId: feedReferralEventId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Trade failed');
      void haptic(data.foundingBeliever ? 'heavy' : 'success');   // felt in the iPhone app (lib/native-app.ts)
      setSuccess(
        mode === 'buy'
          ? `Bought ${Number(data.shares).toFixed(4)} shares of ${artistName} at ${formatCents(data.priceCents)}${data.feeCents ? ` (fee ${formatCents(data.feeCents)})` : ''}.`
          : `Sold ${Number(data.shares).toFixed(4)} shares of ${artistName} at ${formatCents(data.priceCents)}.`
      );
      setConfirming(false);
      if (data.foundingBeliever && typeof data.foundingBeliever === 'object') setReveal(data.foundingBeliever as FoundingCardData);
      router.refresh();
    } catch (err: any) {
      setError(err.message ?? 'Trade failed');
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  }

  function sellAll() {
    setMode('sell');
    setDollars((marketValueCents / 100).toFixed(2));
    setSellAllIntent(true);
    resetAfterAction();
  }

  function setMax() {
    if (mode === 'buy') {
      setDollars((creditsCents / 100).toFixed(2));
      setSellAllIntent(false);
    } else {
      setDollars((marketValueCents / 100).toFixed(2));
      setSellAllIntent(true);
    }
    resetAfterAction();
  }

  const row = 'flex justify-between';
  const rowLabel = { color: 'var(--text-faint)' };

  return (
    <div id="trade-panel" className="next-card p-[22px] flex flex-col gap-4 sticky top-6">
      {reveal && <FoundingReveal card={reveal} onClose={() => setReveal(null)} />}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="font-display font-bold text-[17px] m-0">Trade</h2>
        <span className="text-[12.5px]" style={{ color: 'var(--text-faint)' }}>
          Balance <span className="num font-semibold" style={{ color: 'var(--text)' }}>{formatCents(creditsCents)}</span>
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 text-[12px]" style={{ color: 'var(--text-faint)' }} data-sheet-hide>
        <div className="rounded-lg px-3 py-2" style={{ background: 'var(--surface-2)' }}>
          <div>24h volume</div>
          <div className="num text-[14px] font-bold mt-0.5" style={{ color: 'var(--text)' }}>{formatCents(volumeCents24h)}</div>
        </div>
        <div className="rounded-lg px-3 py-2" style={{ background: 'var(--surface-2)' }}>
          <div>Backed recently</div>
          <div className="num text-[14px] font-bold mt-0.5" style={{ color: 'var(--text)' }}>{recentBackerCount24h} {recentBackerCount24h === 1 ? 'person' : 'people'}</div>
        </div>
      </div>

      <div className="text-[12px] flex justify-between gap-2 flex-wrap" style={{ color: 'var(--text-faint)' }} aria-label="Quotes for 100 Credits">
        <span>Buy 100 Credits: <span className="num font-semibold" style={{ color: 'var(--text)' }}>{formatCents(ask100)}</span>/share</span>
        <span>Sell 100 Credits: <span className="num font-semibold" style={{ color: 'var(--text)' }}>{formatCents(bid100)}</span>/share</span>
      </div>

      {sellOnlyNote && !delisted && (
        <div role="status" className="text-[13px] rounded-xl border px-3.5 py-3" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
          {sellOnlyNote} You can still sell what you hold.
        </div>
      )}

      {delisted && (
        <div role="status" className="text-[13px] rounded-xl border px-3.5 py-3" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
          {artistName} is no longer listed on NEXT, so nobody can buy in. You can still sell what you hold, at the market maker&apos;s price.
        </div>
      )}

      {halted && (
        <div role="status" className="text-[13px] rounded-xl border px-3.5 py-3" style={{ borderColor: 'var(--down)', color: 'var(--text)' }}>
          Trading in {artistName} is paused while the market is checked. Your Credits and shares are safe.
        </div>
      )}

      {ownedShares > 0 && (
        <div className="text-[13px] rounded-xl border p-3 flex flex-col gap-1.5" style={{ borderColor: 'var(--border-soft)' }}>
          <div className={row}><span style={rowLabel}>Shares owned</span><span className="num">{ownedShares.toFixed(4)}</span></div>
          <div className={row}><span style={rowLabel}>Avg cost</span><span className="num">{formatCents(ownedShares > 0 ? costBasisCents / ownedShares : 0)}</span></div>
          <div className={row}><span style={rowLabel}>Market value</span><span className="num">{formatCents(marketValueCents)}</span></div>
          <div className={row}>
            <span style={rowLabel}>Unrealized P&amp;L</span>
            <span className="num" style={{ color: unrealizedPnlCents >= 0 ? 'var(--up)' : 'var(--down)' }}>
              {unrealizedPnlCents >= 0 ? '+' : ''}{formatCents(unrealizedPnlCents)}
            </span>
          </div>
        </div>
      )}

      {success && (
        <div className="text-[13px] rounded-xl border px-3.5 py-3 flex items-center gap-2" style={{ borderColor: 'var(--up)', background: 'oklch(65% 0.16 150 / 0.1)', color: 'var(--up)' }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="shrink-0"><path d="M20 6 9 17l-5-5" /></svg>
          <span>{success}</span>
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          aria-pressed={mode === 'buy'}
          className="flex-1 text-center py-2.5 rounded-[10px] text-[13.5px] font-bold disabled:opacity-40"
          style={mode === 'buy' ? { background: 'var(--ember)', color: 'var(--on-ember)' } : { border: '1px solid var(--border-soft)', color: 'var(--text-muted)' }}
          onClick={() => { setMode('buy'); setSellAllIntent(false); resetAfterAction(); }}
          disabled={sellOnly}
        >
          Buy
        </button>
        <button
          type="button"
          aria-pressed={mode === 'sell'}
          className="flex-1 text-center py-2.5 rounded-[10px] text-[13.5px] font-bold disabled:opacity-40"
          style={mode === 'sell' ? { background: 'var(--down)', color: 'var(--on-ember)' } : { border: '1px solid var(--border-soft)', color: 'var(--text-muted)' }}
          onClick={() => { setMode('sell'); resetAfterAction(); }}
          disabled={ownedShares <= 0}
        >
          Sell
        </button>
      </div>

      {!confirming ? (
        <form onSubmit={startConfirm} className="flex flex-col gap-2">
          <label className="text-[12.5px]" style={rowLabel} htmlFor="trade-panel-next-credits">{mode === 'buy' ? 'Spend' : 'Sell'} (NEXT Credits $)</label>
          <input id="trade-panel-next-credits"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            className="num rounded-[10px] px-3.5 py-3 text-lg font-semibold outline-none"
            style={{ border: `1px solid ${overBalance ? 'var(--down)' : 'var(--ember-line)'}`, background: 'var(--bg)', color: 'var(--text)' }}
            value={dollars}
            onChange={(e) => { setDollars(e.target.value); setSellAllIntent(false); setSuccess(null); }}
          />
          <div className="flex gap-1.5 flex-wrap">
            {PRESETS_BUY.map((amt) => (
              <button
                key={amt}
                type="button"
                // shows (and announces) which preset is the current amount
                aria-pressed={!sellAllIntent && amountCents === amt * 100}
                className="px-3 py-[5px] rounded-full text-xs"
                style={!sellAllIntent && amountCents === amt * 100
                  ? { border: '1px solid var(--ember-line)', color: 'var(--text)', background: 'var(--surface-2)' }
                  : { border: '1px solid var(--border-soft)', color: 'var(--text-muted)' }}
                onClick={() => { setDollars(String(amt)); setSellAllIntent(false); setSuccess(null); }}
              >
                ${amt}
              </button>
            ))}
            <button
              type="button"
              className="px-3 py-[5px] rounded-full text-xs"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)' }}
              onClick={setMax}
            >
              MAX
            </button>
          </div>

          {overBalance && (
            <p className="text-[12.5px] m-0" style={{ color: 'var(--down)' }}>
              That&apos;s more than your {formatCents(creditsCents)} balance — lower the amount or hit MAX.
            </p>
          )}
          {priceMoved && (
            <p role="status" className="text-[12.5px] m-0" style={{ color: 'var(--gold)' }}>
              The price just changed. The numbers below are updated — review them again before confirming.
            </p>
          )}
          {belowMinimum && (
            <p className="text-[12.5px] m-0" style={{ color: 'var(--down)' }}>
              The smallest purchase is {formatCents(MIN_BUY_CENTS)}.
            </p>
          )}
          {overOwned && (
            <p className="text-[12.5px] m-0" style={{ color: 'var(--text-faint)' }}>
              You only own {formatCents(marketValueCents)} worth — this will sell all {ownedShares.toFixed(4)} shares instead.
            </p>
          )}

          {hasAmount && (
            <div className="text-[12.5px] rounded-xl p-3 flex flex-col gap-1.5 mt-1" style={{ background: 'var(--surface-2)' }}>
              <div className={row}>
                <span style={rowLabel}>
                  {mode === 'sell' && sellAllIntent ? "You're selling" : `You're ${mode === 'buy' ? 'buying' : 'selling'} approximately`}
                </span>
                <span className="num" style={{ color: 'var(--text)' }}>{previewShares.toFixed(4)} shares</span>
              </div>
              {buyQuote ? (
                <>
                  <div className={row}><span style={rowLabel}>Trading fee ({BUY_FEE_BPS / 100}%)</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(buyQuote.feeCents)}</span></div>
                  <div className={row}><span style={rowLabel}>Goes into the market</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(buyQuote.netCents)}</span></div>
                </>
              ) : (
                <div className={row}><span style={rowLabel}>Trading fee</span><span className="num" style={{ color: 'var(--text)' }}>None on sales</span></div>
              )}
              <div className={row}><span style={rowLabel}>Average price per share{buyQuote ? ' (incl. fee)' : ''}</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(averagePaidCents)}</span></div>
              <div className={row}><span style={rowLabel}>Estimated price after trade</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(postTradePriceCents)}</span></div>
              <div className={row}><span style={rowLabel}>Remaining cash after trade</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(Math.max(0, creditsAfterCents))}</span></div>
            </div>
          )}

          {error && <p className="text-sm" style={{ color: 'var(--down)' }}>{error}</p>}
          <button
            type="submit"
            className="text-center py-[13px] rounded-xl text-[14.5px] font-bold disabled:opacity-40"
            style={
              mode === 'buy'
                ? { background: 'var(--ember)', color: 'var(--on-ember)', boxShadow: '0 8px 24px -8px var(--ember-line)' }
                : { background: 'var(--down)', color: 'var(--on-ember)' }
            }
            disabled={!canSubmit}
          >
            Review {mode === 'buy' ? 'purchase' : 'sale'}
          </button>
          {ownedShares > 0 && mode === 'sell' && (
            <button type="button" className="next-btn-ghost text-sm py-2 rounded-[10px]" onClick={sellAll}>Sell all</button>
          )}
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="text-[13px] rounded-xl border p-4 flex flex-col gap-2" style={{ borderColor: 'var(--border)' }}>
            <p className="m-0 font-semibold" style={{ color: 'var(--text)' }}>
              {mode === 'sell' && sellAllIntent
                ? `Confirm: Sell all ${previewShares.toFixed(4)} shares of ${artistName}`
                : `Confirm: ${mode === 'buy' ? 'Buy' : 'Sell'} ~${previewShares.toFixed(4)} shares of ${artistName}`}
            </p>
            <div className={row}><span style={rowLabel}>{mode === 'buy' ? 'Spending' : 'Selling'}</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(mode === 'sell' && sellQuote ? sellQuote.proceedsCents : amountCents)}</span></div>
            {buyQuote && (
              <div className={row}><span style={rowLabel}>Of which trading fee ({BUY_FEE_BPS / 100}%)</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(buyQuote.feeCents)}</span></div>
            )}
            <div className={row}><span style={rowLabel}>Average price per share{buyQuote ? ' (incl. fee)' : ''}</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(averagePaidCents)}</span></div>
            <div className={row}><span style={rowLabel}>Price after</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(postTradePriceCents)}</span></div>
            <div className={row}><span style={rowLabel}>Remaining cash after</span><span className="num" style={{ color: 'var(--text)' }}>{formatCents(Math.max(0, creditsAfterCents))}</span></div>
          </div>
          <p className="text-[11px] m-0" style={{ color: 'var(--text-faint)' }}>
            This is paper trading — NEXT Credits are virtual, and no real money changes hands.
          </p>
          {error && <p className="text-sm" style={{ color: 'var(--down)' }}>{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              className="flex-1 text-center py-[13px] rounded-xl text-[14.5px] font-bold disabled:opacity-60"
              style={
                mode === 'buy'
                  ? { background: 'var(--ember)', color: 'var(--on-ember)', boxShadow: '0 8px 24px -8px var(--ember-line)' }
                  : { background: 'var(--down)', color: 'var(--on-ember)' }
              }
              onClick={confirmTrade}
              disabled={saving}
            >
              {saving ? 'Placing order…' : `Confirm ${mode === 'buy' ? 'purchase' : 'sale'}`}
            </button>
            <button type="button" className="next-btn-ghost px-5 rounded-xl text-[13.5px] font-semibold" onClick={() => setConfirming(false)} disabled={saving}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <p className="text-[11px] leading-relaxed m-0" style={{ color: 'var(--text-faint)' }}>
        Virtual trading: NEXT Credits have no cash value and can&apos;t be withdrawn. You trade with the NEXT market maker,
        which always takes the other side; the price moves ~{(priceImpactPct(1_000_000, depthCents) * 100).toFixed(1)}% per $10,000 bought or sold.
        Purchases pay a {BUY_FEE_BPS / 100}% fee; sales pay none.
        {reserveCents != null && <> Its reserve of {formatCents(reserveCents)} covers everything every holder could be paid.</>}
      </p>
    </div>
  );
}
