import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { checkApplicationCode, reviewApplication } from '@/lib/account-types';

export const dynamic = 'force-dynamic';

// Approve or turn down an Artist or Scout application. Admin only; logged (lib/account-types.ts).
export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { decision?: unknown; note?: unknown; artistId?: unknown; codeSeen?: unknown; createListing?: unknown } | null;
  if (body?.decision !== 'approved' && body?.decision !== 'rejected') return NextResponse.json({ error: 'Approve or reject.' }, { status: 400 });
  let artistId: number | null | undefined;
  if (body.artistId === null || body.artistId === '') artistId = null;
  else if (body.artistId !== undefined) {
    artistId = Number(body.artistId);
    if (!Number.isInteger(artistId) || artistId <= 0) return NextResponse.json({ error: 'Pick an artist profile or none.' }, { status: 400 });
  }
  const r = await reviewApplication(id, body.decision, { id: admin.id, name: admin.name }, {
    note: typeof body.note === 'string' ? body.note : undefined, artistId,
    codeSeen: body.codeSeen === true, createListing: body.createListing === true,
  });
  return r.ok ? NextResponse.json(r.application) : NextResponse.json({ error: r.error }, { status: 409 });
}

// Staff: look for the Artist's bio code on their YouTube channel now (lib/artist-signup.ts).
export async function POST(_req: Request, props: { params: Promise<{ id: string }> }) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const r = await checkApplicationCode(id);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
