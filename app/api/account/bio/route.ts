import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { setBio } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// Your one-line bio on your profile (lib/profile-social.ts, BIO_MAX).
export async function PATCH(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { bio?: unknown } | null;
  const r = await setBio(user.id, body?.bio ?? '');
  return r.ok ? NextResponse.json({ bio: r.bio }) : NextResponse.json({ error: r.error }, { status: 400 });
}
