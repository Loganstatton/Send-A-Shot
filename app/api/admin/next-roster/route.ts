import { NextResponse } from 'next/server';
import { logAdminAction } from '@/lib/audit';
import { getAdminUser } from '@/lib/auth';
import { setListedOnNext } from '@/lib/next-roster';

export const dynamic = 'force-dynamic';

// Hide artists from NEXT or relist them. A signed-in admin only (it changes the market; the shared cron secret
// can't), and every change is in the audit log and on each artist's own log.
export async function POST(req: Request) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const body = await req.json().catch(() => null);
  const ids = Array.isArray(body?.ids) ? body.ids.map(Number).filter((n: number) => Number.isInteger(n)).slice(0, 500) : [];
  if (ids.length === 0 || typeof body?.listed !== 'boolean') return NextResponse.json({ error: 'Choose at least one artist.' }, { status: 400 });
  const { changed } = await setListedOnNext(ids, body.listed, { id: admin.id, name: admin.name });
  for (const id of changed) await logAdminAction(admin.id, body.listed ? 'artist_relisted_on_next' : 'artist_hidden_from_next', { type: 'artist', id });
  return NextResponse.json({ changed: changed.length });
}
