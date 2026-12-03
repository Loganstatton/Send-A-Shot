import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { setLike } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { liked?: unknown } | null;
  if (typeof body?.liked !== 'boolean') return NextResponse.json({ error: 'liked must be true or false' }, { status: 400 });
  const r = await setLike(user, id, body.liked);
  return r.ok ? NextResponse.json({ likeCount: r.likeCount }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
