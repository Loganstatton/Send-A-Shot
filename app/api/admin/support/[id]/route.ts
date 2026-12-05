import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { setSupportHandled } from '@/lib/support';

export const dynamic = 'force-dynamic';

// POST { handled: boolean } — mark a Support message answered, or open it again.
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number((await props.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  const { handled } = (await req.json().catch(() => ({}))) as { handled?: unknown };
  if (typeof handled !== 'boolean') return NextResponse.json({ error: 'handled must be true or false' }, { status: 400 });
  if (!(await setSupportHandled(admin.id, id, handled))) return NextResponse.json({ error: 'not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
