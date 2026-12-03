import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { setFollow } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, props: { params: Promise<{ userId: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number((await props.params).userId);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { follow?: unknown } | null;
  if (typeof body?.follow !== 'boolean') return NextResponse.json({ error: 'follow must be true or false' }, { status: 400 });
  const r = await setFollow(user, id, body.follow);
  return r.ok ? NextResponse.json({ followers: r.followers }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
