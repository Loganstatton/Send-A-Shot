// Phase 2 market events (docs/PHASE-2-PLAN.md). Every committed market change — trade, listing, depth change,
// pause, resume — is one row in next_market_events, written inside the same transaction as the change while
// that artist's row is locked. So, per artist, sequence order is commit order, and a refused or rolled-back
// trade never produces an event.
//
// Pages don't stream (the production instance is the free tier); they poll a cheap fingerprint of this table
// (getMarketPulse) every few seconds and re-render from the database when it moves. Everything on screen
// therefore always comes from the same queries as a fresh page load. The trade tape is anonymous: no user id
// is stored here or returned.
import { db } from './pg';
import { buildCandles, CANDLE_INTERVALS, type Candle, type CandleInterval } from './candles';

export type MarketEventKind = 'trade' | 'listed' | 'depth' | 'halt' | 'resume';
export type MarketEventInput = {
  artistId: number; kind: MarketEventKind; createdAt?: string;
  side?: 'buy' | 'sell'; creditsCents?: number; feeCents?: number; shares?: number | string;
  fillPriceCents?: number; priceAfterCents?: number | null; depthCents?: number; transactionId?: number;
};

// Must be called inside the transaction that made the change (and, for an artist's market, while its row is
// locked), so the event commits — or rolls back — with it.
export async function recordMarketEvent(e: MarketEventInput): Promise<void> {
  await db.prepare(`
    INSERT INTO next_market_events (created_at, artist_id, kind, side, credits_cents, fee_cents, shares, fill_price_cents, price_after_cents, depth_cents, transaction_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    e.createdAt ?? new Date().toISOString(), e.artistId, e.kind, e.side ?? null, e.creditsCents ?? null, e.feeCents ?? null,
    e.shares == null ? null : String(e.shares), e.fillPriceCents ?? null, e.priceAfterCents ?? null, e.depthCents ?? null, e.transactionId ?? null,
  );
}

export type MarketPulse = {
  // Changes whenever any event (for this artist, or anywhere) commits. Count AND latest seq: a slower
  // transaction can commit an earlier seq after a later one, which the count still catches.
  fingerprint: string;
  latestSeq: number;
  serverTime: string;
  artist?: { id: number; priceCents: number | null; halted: boolean };
};

export async function getMarketPulse(artistId?: number): Promise<MarketPulse> {
  const row = (artistId == null
    ? await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS m FROM next_market_events').get()
    : await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS m FROM next_market_events WHERE artist_id = ?').get(artistId)) as { n: number; m: number };
  const pulse: MarketPulse = { fingerprint: `${Number(row.n)}:${Number(row.m)}`, latestSeq: Number(row.m), serverTime: new Date().toISOString() };
  if (artistId != null) {
    const a = (await db.prepare('SELECT id, next_current_price_cents AS p, next_trading_halted_at AS h FROM artists WHERE id = ?').get(artistId)) as
      { id: number; p: number | null; h: string | null } | undefined;
    if (a) {
      pulse.artist = { id: a.id, priceCents: a.p == null ? null : Number(a.p), halted: Boolean(a.h) };
      pulse.fingerprint += `:${a.h ? 'h' : 'o'}`;
    }
  }
  return pulse;
}

// The public trade tape for one artist: anonymous by design (no user id or name exists in these rows).
export type TapeTrade = { seq: number; createdAt: string; side: 'buy' | 'sell'; creditsCents: number; shares: number; fillPriceCents: number | null };
export async function getTradeTape(artistId: number, limit = 12): Promise<TapeTrade[]> {
  const rows = (await db.prepare(`
    SELECT id AS seq, created_at, side, credits_cents, shares, fill_price_cents
    FROM next_market_events WHERE artist_id = ? AND kind = 'trade' ORDER BY id DESC LIMIT ?
  `).all(artistId, Math.max(1, Math.min(50, limit)))) as { seq: number; created_at: string; side: 'buy' | 'sell'; credits_cents: number; shares: number; fill_price_cents: number | null }[];
  return rows.map((r) => ({ seq: Number(r.seq), createdAt: r.created_at, side: r.side, creditsCents: Number(r.credits_cents),
    shares: Number(r.shares), fillPriceCents: r.fill_price_cents == null ? null : Number(r.fill_price_cents) }));
}

// Candles for one artist (lib/candles.ts): prices from the market's own price history, volume from trades.
export async function getCandles(artistId: number, interval: CandleInterval): Promise<Candle[]> {
  const prices = (await db.prepare('SELECT recorded_at, price_cents FROM next_price_history WHERE artist_id = ? ORDER BY recorded_at ASC, id ASC').all(artistId)) as
    { recorded_at: string; price_cents: number }[];
  const trades = (await db.prepare("SELECT created_at, credits_cents FROM next_market_events WHERE artist_id = ? AND kind = 'trade' ORDER BY id ASC").all(artistId)) as
    { created_at: string; credits_cents: number }[];
  return buildCandles(prices.map((p) => ({ at: p.recorded_at, priceCents: Number(p.price_cents) })),
    trades.map((t) => ({ at: t.created_at, creditsCents: Number(t.credits_cents) })), interval);
}
export function isCandleInterval(v: unknown): v is CandleInterval { return typeof v === 'string' && v in CANDLE_INTERVALS; }
