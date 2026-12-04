import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { applyForAccountType, chooseTrader, validateArtistApplication, validateScoutApplication } from '@/lib/account-types';
import { getGenreOptions } from '@/lib/genre-prefs';

export const dynamic = 'force-dynamic';

// The one-time choice of account type (lib/account-types.ts): { type: 'trader' } is final straight away;
// { type: 'artist' | 'scout', application } sends an application for review. Once chosen it can't be changed
// here — the only exception is a turned-down applicant choosing Trader, once.
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { type?: unknown; application?: unknown } | null;
  const type = body?.type;

  if (type === 'trader') {
    const r = await chooseTrader(user.id);
    return r.ok ? NextResponse.json({ ok: true, accountType: 'trader', status: 'approved' }) : NextResponse.json({ error: r.error }, { status: 409 });
  }
  if (type !== 'artist' && type !== 'scout') return NextResponse.json({ error: 'Choose Trader, Artist or Scout.' }, { status: 400 });
  if (user.account_type) return NextResponse.json({ error: 'Your account type is already set and can’t be changed.' }, { status: 409 });

  const checked = type === 'artist'
    ? await validateArtistApplication(body?.application)
    : validateScoutApplication(body?.application, await getGenreOptions());
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const r = await applyForAccountType(user.id, type, checked.value);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
  return NextResponse.json({ ok: true, accountType: type, status: 'pending', verificationCode: r.verificationCode }, { status: 201 });
}
