import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { deleteComment } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// The commenter deletes their comment, or the profile owner removes it from their post; staff hide it.
export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const r = await deleteComment(user, id);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
