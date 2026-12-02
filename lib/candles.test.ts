import { describe, expect, it } from 'vitest';
import { buildCandles } from './candles';

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

describe('buildCandles — candles from trades only', () => {
  const prices = [
    { at: at(0), priceCents: 1000 },              // listing (not a trade)
    { at: at(10), priceCents: 1010 }, { at: at(20), priceCents: 1005 }, { at: at(50), priceCents: 1020 },   // minute 0
    { at: at(200), priceCents: 990 },                                                                          // minute 3
  ];
  const trades = [{ at: at(10), creditsCents: 10_000 }, { at: at(20), creditsCents: 5_000 }, { at: at(50), creditsCents: 20_000 }, { at: at(200), creditsCents: 30_000 }];

  it('one candle per period with trades; empty periods have none', () => {
    const c = buildCandles(prices, trades, '1m', T0 + 3600_000);
    expect(c.map((x) => x.time)).toEqual([Math.floor(T0 / 1000), Math.floor(T0 / 1000) + 180]);
  });
  it('open is the price just before the first trade; close after the last; high/low include the open; volume sums Credits', () => {
    const [a, b] = buildCandles(prices, trades, '1m', T0 + 3600_000);
    expect(a).toMatchObject({ open: 1000, close: 1020, high: 1020, low: 1000, volumeCents: 35_000, trades: 3 });
    expect(b).toMatchObject({ open: 1020, close: 990, high: 1020, low: 990, volumeCents: 30_000, trades: 1 });
  });
  it('a listing with no trades makes no candle', () => {
    expect(buildCandles([{ at: at(0), priceCents: 1000 }], [], '1h', T0 + 60_000)).toEqual([]);
  });
  it('the daily view keeps all history; the minute view only the last day', () => {
    const old = [{ at: new Date(T0 - 3 * 86_400_000).toISOString(), priceCents: 900 }, ...prices];
    const oldTrades = [{ at: old[0].at, creditsCents: 1_000 }, ...trades];
    expect(buildCandles(old, oldTrades, '1d', T0 + 3600_000)).toHaveLength(2);
    expect(buildCandles(old, oldTrades, '1m', T0 + 3600_000)).toHaveLength(2);
  });
});
