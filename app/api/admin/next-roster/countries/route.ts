import { NextResponse } from 'next/server';
import { logAdminAction } from '@/lib/audit';
import { getAdminUser } from '@/lib/auth';
import { checkListedCountries } from '@/lib/next-roster';

export const dynamic = 'force-dynamic';

// Look up the country of every listed artist's YouTube channel (lib/next-roster.ts). Admin only. Changes nothing on
// NEXT by itself — hiding is a separate, confirmed step on the roster page.
export async function POST() {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const r = await checkListedCountries();
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 });
  await logAdminAction(admin.id, 'next_roster_countries_checked', undefined, `${r.checked} checked; no channel: ${r.noChannel.length}`);
  return NextResponse.json(r);
}
