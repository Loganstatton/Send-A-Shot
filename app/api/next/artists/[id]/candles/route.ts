import { NextResponse } from 'next/server';
import { getCandles, isCandleInterval } from '@/lib/market-events';

export const dynamic = 'force-dynamic';

// Phase 2: candlesticks for one artist, built only from completed trades (lib/candles.ts). Public.
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const id = Number((await props.params).id);
  const interval = new URL(req.url).searchParams.get('interval') ?? '1h';
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  if (!isCandleInterval(interval)) return NextResponse.json({ error: 'interval must be 1m, 5m, 1h or 1d' }, { status: 400 });
  return NextResponse.json({ interval, candles: await getCandles(id, interval) }, { headers: { 'Cache-Control': 'no-store' } });
}
