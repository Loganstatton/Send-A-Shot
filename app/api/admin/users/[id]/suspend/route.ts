import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { setSuspended } from '@/lib/suspension';

export const dynamic = 'force-dynamic';

// POST { suspend: boolean, reason?: string } — lib/suspension.ts.
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number((await props.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as { suspend?: unknown; reason?: unknown };
  if (typeof body.suspend !== 'boolean') return NextResponse.json({ error: 'suspend must be true or false' }, { status: 400 });
  const r = await setSuspended(admin, id, body.suspend, body.reason);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, suspended: body.suspend });
}
