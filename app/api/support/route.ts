import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { clientIp } from '@/lib/login-guard';
import { submitSupportRequest } from '@/lib/support';

export const dynamic = 'force-dynamic';

// POST from the public Support page (lib/support.ts). Works signed out.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const user = await getSessionUser();
  const r = await submitSupportRequest({
    name: body.name ?? user?.name, email: body.email ?? user?.email, topic: body.topic, message: body.message,
    website: body.website, userId: user?.id ?? null, ip: clientIp(req.headers),
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
