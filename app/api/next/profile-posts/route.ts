import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { createPost } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// An approved Artist or Scout posts on their own profile (lib/profile-social.ts).
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { body?: unknown; link?: unknown } | null;
  const r = await createPost(user, body?.body, body?.link);
  return r.ok ? NextResponse.json({ id: r.id }, { status: 201 }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
