import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { addComment } from '@/lib/profile-social';

export const dynamic = 'force-dynamic';

// Anyone signed in comments on an Artist's or Scout's post.
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { body?: unknown } | null;
  const r = await addComment(user, id, body?.body);
  return r.ok ? NextResponse.json({ id: r.id }, { status: 201 }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
}
