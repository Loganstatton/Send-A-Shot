// Candlesticks built only from completed trades (Phase 2). A period with no trades has NO candle — nothing is
// filled in or invented. For a period with trades:
//   open  = the market price just before its first trade (the previous close, or the listing price)
//   close = the market price after its last trade
//   high / low = the highest / lowest market price reached, open included
//   volume = Credits traded by players (purchases fee included, sales as paid)
export type CandleInterval = '1m' | '5m' | '1h' | '1d';
export const CANDLE_INTERVALS: Record<CandleInterval, { seconds: number; lookbackSeconds: number | null }> = {
  '1m': { seconds: 60, lookbackSeconds: 24 * 3600 },          // the last day
  '5m': { seconds: 300, lookbackSeconds: 7 * 24 * 3600 },     // the last week
  '1h': { seconds: 3600, lookbackSeconds: 90 * 24 * 3600 },   // the last 90 days
  '1d': { seconds: 86_400, lookbackSeconds: null },           // all history
};
export type Candle = { time: number; open: number; high: number; low: number; close: number; volumeCents: number; trades: number };
export type PricePoint = { at: string; priceCents: number };      // every price the market has had, oldest first
export type TradePoint = { at: string; creditsCents: number };     // every trade, with the Credits it moved

export function buildCandles(prices: PricePoint[], trades: TradePoint[], interval: CandleInterval, nowMs = Date.now()): Candle[] {
  const { seconds, lookbackSeconds } = CANDLE_INTERVALS[interval];
  const bucketOf = (iso: string) => Math.floor(new Date(iso).getTime() / 1000 / seconds) * seconds;
  const from = lookbackSeconds == null ? -Infinity : Math.floor(nowMs / 1000) - lookbackSeconds;

  const tradesByBucket = new Map<number, { volume: number; n: number }>();
  for (const t of trades) {
    const b = bucketOf(t.at);
    const cur = tradesByBucket.get(b) ?? { volume: 0, n: 0 };
    cur.volume += Math.abs(t.creditsCents); cur.n += 1;
    tradesByBucket.set(b, cur);
  }
  const sorted = [...prices].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const candles: Candle[] = [];
  let lastPrice: number | null = null;
  let i = 0;
  const buckets = [...tradesByBucket.keys()].sort((a, b) => a - b);
  for (const b of buckets) {
    // everything before this bucket sets the opening price
    while (i < sorted.length && bucketOf(sorted[i].at) < b) { lastPrice = sorted[i].priceCents; i++; }
    const inBucket: number[] = [];
    while (i < sorted.length && bucketOf(sorted[i].at) === b) { inBucket.push(sorted[i].priceCents); i++; }
    if (inBucket.length === 0) continue;                       // a trade with no recorded price: nothing to draw
    const open = lastPrice ?? inBucket[0];
    const close = inBucket[inBucket.length - 1];
    lastPrice = close;
    if (b < from) continue;
    const t = tradesByBucket.get(b)!;
    candles.push({ time: b, open, close, high: Math.max(open, ...inBucket), low: Math.min(open, ...inBucket), volumeCents: t.volume, trades: t.n });
  }
  return candles;
}
