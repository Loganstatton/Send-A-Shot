import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { getRetirementCandidates, retireArtist } from '@/lib/artist-retirement';
import { reconcileMarket } from '@/lib/market-ledger';
import { logAdminAction } from '@/lib/audit';
import { setSignupOnlyListing, signupOnlyListing } from '@/lib/next-listing';

export const dynamic = 'force-dynamic';

// GET: the artists that didn't sign up themselves, with what retiring each would pay its holders.
export async function GET() {
  if (!(await getAdminUser())) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return NextResponse.json({ candidates: await getRetirementCandidates(), signupOnly: await signupOnlyListing() });
}

// PATCH { signupOnly: boolean } — "Only artists who join NEXT" (lib/next-listing.ts).
export async function PATCH(req: Request) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const { signupOnly } = (await req.json().catch(() => ({}))) as { signupOnly?: unknown };
  if (typeof signupOnly !== 'boolean') return NextResponse.json({ error: 'signupOnly must be true or false' }, { status: 400 });
  await setSignupOnlyListing(signupOnly);
  await logAdminAction(admin.id, 'next_signup_only_listing', undefined, signupOnly ? 'on' : 'off');
  return NextResponse.json({ ok: true, signupOnly });
}

// POST { artistIds: number[], reason: string } — retire each (lib/artist-retirement.ts), then reconcile the market.
export async function POST(req: Request) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { artistIds?: unknown; reason?: unknown };
  const ids = Array.isArray(body.artistIds) ? body.artistIds.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
  const reason = typeof body.reason === 'string' ? body.reason : '';
  if (ids.length === 0 || ids.length > 200) return NextResponse.json({ error: 'Choose the artists to retire.' }, { status: 400 });
  if (!reason.trim()) return NextResponse.json({ error: 'Say why (it’s kept in the audit log).' }, { status: 400 });
  const results = [];
  for (const id of ids) {
    const r = await retireArtist(admin, id, reason);
    results.push(r.ok ? { ok: true, ...r.preview } : { artistId: id, ok: false, error: r.error });
  }
  const books = await reconcileMarket({ record: true });
  return NextResponse.json({ results, reconciliationOk: books.ok, issues: books.issues.slice(0, 10) });
}
