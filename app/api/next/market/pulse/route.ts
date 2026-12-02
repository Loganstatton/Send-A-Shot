import { NextResponse } from 'next/server';
import { getMarketPulse } from '@/lib/market-events';

export const dynamic = 'force-dynamic';

// Phase 2: what open pages poll every few seconds. A fingerprint of the market event log (for one artist, or
// the whole market); when it changes, the page re-renders from the database. Public and anonymous: no user
// data, just counts, the latest sequence number, and an artist's price and paused state.
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get('artist');
  const artistId = raw == null ? undefined : Number(raw);
  if (artistId !== undefined && !Number.isInteger(artistId)) return NextResponse.json({ error: 'invalid artist' }, { status: 400 });
  return NextResponse.json(await getMarketPulse(artistId), { headers: { 'Cache-Control': 'no-store' } });
}
