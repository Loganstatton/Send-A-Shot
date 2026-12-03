import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { setHidden } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// Hide or restore a reported profile post or comment. Admin only; logged.
export async function PATCH(req: Request) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { kind?: unknown; id?: unknown; hidden?: unknown } | null;
  const id = Number(body?.id);
  if ((body?.kind !== 'post' && body?.kind !== 'comment') || !Number.isInteger(id) || typeof body?.hidden !== 'boolean') {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }
  const r = await setHidden(admin, body.kind, id, body.hidden);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
