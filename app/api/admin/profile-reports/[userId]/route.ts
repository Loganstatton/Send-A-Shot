import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { resolveProfileReports } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// Staff: a reported profile — clear its photo and bio, or dismiss the reports. { action: 'clear' | 'dismiss' }.
export async function POST(req: Request, props: { params: Promise<{ userId: string }> }) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number((await props.params).userId);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== 'clear' && body?.action !== 'dismiss') return NextResponse.json({ error: 'Clear or dismiss.' }, { status: 400 });
  const r = await resolveProfileReports(admin, id, body.action);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
