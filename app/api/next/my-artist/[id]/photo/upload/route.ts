import { NextResponse } from 'next/server';
import { getArtist, setArtistPhotoByOwner } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { processUpload, saveImage } from '@/lib/user-images';

export const dynamic = 'force-dynamic';

// An Artist uploads the photo for their NEXT page (multipart: "photo", and "rightsConfirmed" = "true"). Re-encoded
// and stored by lib/user-images.ts; recorded as ARTIST_PROVIDED with the rights confirmation, like a linked photo.
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  const artist = await getArtist(id);
  if (!artist || artist.claimed_by_user_id !== user.id) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const form = await req.formData().catch(() => null);
  if (form?.get('rightsConfirmed') !== 'true') {
    return NextResponse.json({ error: 'Confirm you own this photo or have permission to use it on NEXT.' }, { status: 400 });
  }
  const img = await processUpload(form.get('photo'), 'artist_photo');
  if (!img.ok) return NextResponse.json({ error: img.error }, { status: img.status });
  const url = await saveImage(user.id, 'artist_photo', img, artist.photo_url ?? null);
  const updated = await setArtistPhotoByOwner(id, url, user.id);
  return NextResponse.json({ ok: true, photo_url: updated?.photo_url ?? url });
}
