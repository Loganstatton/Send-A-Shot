import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { report } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// Report a profile post or comment; three different reporters hide it until staff review (lib/profile-social.ts).
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { kind?: unknown; id?: unknown; reason?: unknown } | null;
  const id = Number(body?.id);
  if ((body?.kind !== 'post' && body?.kind !== 'comment') || !Number.isInteger(id)) return NextResponse.json({ error: 'Report a post or a comment.' }, { status: 400 });
  const r = await report(user, body.kind, id, body.reason);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
