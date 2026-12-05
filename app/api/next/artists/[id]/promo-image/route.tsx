import { isListedOnNext } from '@/lib/next-listing';
import { NextResponse } from 'next/server';
import { getArtist, getFoundingBelieverCountForArtist, getNextArtist } from '@/lib/db';
import { artistShareUrl, appBaseUrl, foundingSpotsLeft } from '@/lib/artist-promo';
import { fetchPhotoDataUrl, renderPromoImage } from '@/lib/promo-image';

export const dynamic = 'force-dynamic';

// An Artist's story image (1080×1920 PNG) for sending fans to their NEXT page. Public: everything on it is already
// on their public page. ?download=1 saves it as a file.
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  const [row, raw] = await Promise.all([getNextArtist(id), getArtist(id)]);
  if (!row || !raw || !isListedOnNext(raw)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const image = await renderPromoImage({
    name: row.artist.name, genre: row.artist.genre, priceCents: row.priceCents,
    spotsLeft: foundingSpotsLeft(await getFoundingBelieverCountForArtist(id)),
    link: artistShareUrl(id, appBaseUrl(new URL(req.url).origin)),
    photoDataUrl: await fetchPhotoDataUrl(raw.photo_url),
  });
  if (new URL(req.url).searchParams.get('download') === '1') {
    const slug = row.artist.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'artist';
    image.headers.set('Content-Disposition', `attachment; filename="${slug}-on-next.png"`);
  }
  return image;
}
