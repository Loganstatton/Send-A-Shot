import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { checkApplicationCode, getLatestApplicationForUser } from '@/lib/account-types';

export const dynamic = 'force-dynamic';

// "I've added it": an Artist applicant asks NEXT to look for their bio code on their YouTube channel now
// (lib/artist-signup.ts). Only their own open application; rate-limited inside checkApplicationCode.
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const app = await getLatestApplicationForUser(user.id);
  if (!app || app.kind !== 'artist' || app.status !== 'pending') return NextResponse.json({ error: 'You don’t have an Artist application waiting.' }, { status: 404 });
  const r = await checkApplicationCode(app.id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ verified: r.verified, note: r.check && r.check.status !== 'found' ? r.check.note : null });
}
