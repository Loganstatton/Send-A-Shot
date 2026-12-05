import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { db } from '@/lib/pg';
import { deleteImageByUrl, processUpload, saveImage } from '@/lib/user-images';

export const dynamic = 'force-dynamic';

// Your profile photo: upload (multipart field "photo") or remove. Re-encoded and stored by lib/user-images.ts.
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const img = await processUpload(form?.get('photo'), 'avatar');
  if (!img.ok) return NextResponse.json({ error: img.error }, { status: img.status });
  const url = await saveImage(user.id, 'avatar', img, user.avatar_url ?? null);
  await db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(url, user.id);
  return NextResponse.json({ ok: true, avatar_url: url });
}

export async function DELETE() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  await db.prepare('UPDATE users SET avatar_url = NULL WHERE id = ?').run(user.id);
  await deleteImageByUrl(user.id, user.avatar_url ?? null);
  return NextResponse.json({ ok: true });
}
