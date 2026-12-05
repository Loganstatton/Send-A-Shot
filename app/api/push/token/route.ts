import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { removePushTokens, savePushToken } from '@/lib/push';

export const dynamic = 'force-dynamic';

// The iPhone app registers its push address here after sign-in (lib/native-app.ts); DELETE forgets it.
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { token?: unknown; platform?: unknown };
  if (!(await savePushToken(user.id, body.token, body.platform))) return NextResponse.json({ error: 'invalid token' }, { status: 400 });
  return NextResponse.json({ ok: true });
}
export async function DELETE(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { token?: unknown };
  await removePushTokens(user.id, typeof body.token === 'string' ? body.token : undefined);
  return NextResponse.json({ ok: true });
}
