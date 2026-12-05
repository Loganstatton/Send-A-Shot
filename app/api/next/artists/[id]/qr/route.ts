import { isListedOnNext } from '@/lib/next-listing';
import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { getArtist } from '@/lib/db';
import { appBaseUrl, artistShareUrl } from '@/lib/artist-promo';

export const dynamic = 'force-dynamic';

// The QR code for an Artist's share link (lib/artist-promo.ts), as an SVG for flyers, merch or a screen at a show.
// Public: it only encodes their public page. ?download=1 saves it as a file.
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  const artist = await getArtist(id);
  if (!artist || !isListedOnNext(artist)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const svg = await QRCode.toString(artistShareUrl(id, appBaseUrl(new URL(req.url).origin)), {
    type: 'svg', margin: 1, color: { dark: '#120b0a', light: '#f3f2ed' }, errorCorrectionLevel: 'M',
  });
  const headers: Record<string, string> = { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' };
  if (new URL(req.url).searchParams.get('download') === '1') {
    const slug = artist.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'artist';
    headers['Content-Disposition'] = `attachment; filename="${slug}-next-qr.svg"`;
  }
  return new NextResponse(svg, { headers });
}
