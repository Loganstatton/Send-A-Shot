import { NextResponse } from 'next/server';
import { logAdminAction } from '@/lib/audit';
import { createActionToken, getAdminUser } from '@/lib/auth';
import { getUserByEmail, getUserById } from '@/lib/db';

export const dynamic = 'force-dynamic';

// A one-time password-reset link an admin can hand to a player directly (a text message, a DM) — for the beta,
// while email isn't switched on, and for anyone whose email doesn't arrive. The same signed token the email
// flow uses: it expires, and it stops working once the password changes. The link is shown to the admin once
// and never stored or logged.
const LINK_TTL_SEC = 24 * 60 * 60;

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number(params.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  const found = await getUserById(id);
  const user = found && (await getUserByEmail(found.email));     // with the password hash the token is bound to
  if (!user) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const token = await createActionToken(user.id, 'reset-password', LINK_TTL_SEC, user.password_hash);
  const appUrl = process.env.APP_URL ?? new URL(req.url).origin;
  await logAdminAction(admin.id, 'reset_link_created', { type: 'user', id });
  return NextResponse.json({ link: `${appUrl}/reset-password?token=${token}`, expiresInHours: LINK_TTL_SEC / 3600 }, { headers: { 'Cache-Control': 'no-store' } });
}
