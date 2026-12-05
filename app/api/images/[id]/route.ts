import { NextResponse } from 'next/server';
import { getImage } from '@/lib/user-images';

export const dynamic = 'force-dynamic';

// An uploaded photo (lib/user-images.ts): always our own re-encoded JPEG. A new upload gets a new id, so a URL never
// changes what it shows and can be cached for good.
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const id = Number((await props.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const img = await getImage(id);
  if (!img) return NextResponse.json({ error: 'not found' }, { status: 404 });
  return new NextResponse(new Uint8Array(img.bytes), {
    headers: { 'Content-Type': img.content_type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
}
