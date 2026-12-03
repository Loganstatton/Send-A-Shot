import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { setCreditBalance } from '@/lib/credit-adjust';

export const dynamic = 'force-dynamic';

// The owner sets a player's Credit balance (lib/credit-adjust.ts). Body: { credits: number (Credits, up to 2
// decimals), reason: string }. Other admins get 403.
export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { credits?: unknown; reason?: unknown } | null;
  const credits = typeof body?.credits === 'number' ? body.credits : typeof body?.credits === 'string' ? Number(body.credits.replace(/,/g, '')) : NaN;
  if (!Number.isFinite(credits) || Math.abs(credits * 100 - Math.round(credits * 100)) > 1e-6) {
    return NextResponse.json({ error: 'Enter a number of Credits, up to 2 decimals.' }, { status: 400 });
  }
  const r = await setCreditBalance(admin, id, Math.round(credits * 100), typeof body?.reason === 'string' ? body.reason : '');
  return r.ok ? NextResponse.json({ beforeCents: r.beforeCents, afterCents: r.afterCents }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
