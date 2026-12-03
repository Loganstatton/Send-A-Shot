import { NextResponse } from 'next/server';
import { createArtistClaim } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  // Only an Artist account can own an artist profile (lib/account-types.ts): a Trader who claimed one could trade
  // the artist they control. New artists claim their profile in the Artist application instead.
  if (user.account_type !== 'artist' && user.role !== 'internal' && user.role !== 'admin') {
    return NextResponse.json({ error: 'Only Artist accounts can claim an artist profile.' }, { status: 403 });
  }

  const id = Number(params.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });

  const body = await req.json().catch(() => null);
  const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : undefined;

  const result = await createArtistClaim(id, user.id, message || undefined);
  if (!result.ok) return NextResponse.json({ error: result.reason }, { status: 400 });

  return NextResponse.json(result.claim, { status: 201 });
}
