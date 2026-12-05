import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { blockUser, unblockUser } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// Block or unblock a player (lib/profile-social.ts). { block: true | false }.
export async function POST(req: Request, props: { params: Promise<{ userId: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number((await props.params).userId);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { block?: unknown } | null;
  if (typeof body?.block !== 'boolean') return NextResponse.json({ error: 'block must be true or false' }, { status: 400 });
  const r = body.block ? await blockUser(user, id) : await unblockUser(user, id);
  return r.ok ? NextResponse.json({ ok: true, blocked: body.block }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
