'use client';
import { useEffect, useRef, useState } from 'react';

type Candle = { time: number; open: number; high: number; low: number; close: number; volumeCents: number; trades: number };
const INTERVALS = [
  { key: '1m', label: '1m', range: 'last 24 hours' },
  { key: '5m', label: '5m', range: 'last 7 days' },
  { key: '1h', label: '1h', range: 'last 90 days' },
  { key: '1d', label: '1d', range: 'all time' },
] as const;
type IntervalKey = (typeof INTERVALS)[number]['key'];

// Canvas charts need concrete colours; the app's theme uses CSS variables (some in oklch), so resolve each to
// rgb by painting one pixel.
function resolveColor(cssVar: string, fallback: string): string {
  try {
    const probe = document.createElement('span'); probe.style.color = `var(${cssVar}, ${fallback})`; document.body.appendChild(probe);
    const c = getComputedStyle(probe).color; probe.remove();
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const ctx = cv.getContext('2d')!;
    ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  } catch { return fallback; }
}

// Phase 2: candlesticks and volume built only from completed trades (lib/candles.ts); periods without trades
// have no candle. TradingView Lightweight Charts (Apache-2.0) with its attribution logo, as its licence asks.
// `version` changes whenever the market moves (LiveMarket re-renders the page), which re-fetches the candles.
export default function PriceCandles({ artistId, version }: { artistId: number; version: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [interval, setIntervalKey] = useState<IntervalKey>('1h');
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/next/artists/${artistId}/candles?interval=${interval}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b: { candles: Candle[] }) => { if (!cancelled) { setCandles(b.candles); setError(false); } })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [artistId, interval, version]);

  useEffect(() => {
    if (!box.current || !candles || candles.length === 0) return;
    let disposed = false;
    let cleanup = () => {};
    import('lightweight-charts').then(({ createChart, CandlestickSeries, HistogramSeries, ColorType }) => {
      if (disposed || !box.current) return;
      const up = resolveColor('--up', '#22a06b'), down = resolveColor('--down', '#e5484d');
      const text = resolveColor('--text-faint', '#8a8a8a'), grid = resolveColor('--border-soft', '#2a2a2a');
      const chart = createChart(box.current, {
        autoSize: true,
        layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: text, attributionLogo: true },
        grid: { vertLines: { color: grid }, horzLines: { color: grid } },
        rightPriceScale: { borderColor: grid },
        timeScale: { borderColor: grid, timeVisible: interval !== '1d', secondsVisible: false },
        localization: { priceFormatter: (p: number) => `$${p.toFixed(2)}` },
      });
      const series = chart.addSeries(CandlestickSeries, {
        upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      });
      series.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.28 } });   // keep candles clear of the volume band
      series.setData(candles.map((c) => ({ time: c.time as never, open: c.open / 100, high: c.high / 100, low: c.low / 100, close: c.close / 100 })));
      const volume = chart.addSeries(HistogramSeries, { priceScaleId: '', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
      volume.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
      volume.setData(candles.map((c) => ({ time: c.time as never, value: c.volumeCents / 100, color: c.close >= c.open ? up : down })));
      chart.timeScale().fitContent();
      cleanup = () => chart.remove();
    });
    return () => { disposed = true; cleanup(); };
  }, [candles, interval]);

  const range = INTERVALS.find((i) => i.key === interval)!.range;
  return (
    <div data-testid="price-candles">
      <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
        <div className="flex gap-1" role="group" aria-label="Candle interval">
          {INTERVALS.map((i) => (
            <button key={i.key} type="button" aria-pressed={interval === i.key} onClick={() => setIntervalKey(i.key)}
              className="px-2.5 py-1 rounded-md text-[12px] font-semibold num"
              style={interval === i.key ? { background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border)' } : { color: 'var(--text-faint)', border: '1px solid transparent' }}>
              {i.label}
            </button>
          ))}
        </div>
        <span className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Candles from trades only · volume in Credits · {range}</span>
      </div>
      {error ? (
        <p className="m-0 text-[13px]" style={{ color: 'var(--text-faint)' }}>The chart couldn&apos;t load. It will try again when the market updates.</p>
      ) : candles === null ? (
        <div className="h-[260px] rounded-lg" style={{ background: 'var(--surface-2)' }} aria-label="Loading chart" />
      ) : candles.length === 0 ? (
        <p className="m-0 py-10 text-center text-[13px]" style={{ color: 'var(--text-faint)' }}>No trades in this period, so there are no candles. Try a longer interval.</p>
      ) : (
        <div ref={box} className="h-[260px] w-full" />
      )}
    </div>
  );
}
