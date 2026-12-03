import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/auth';
import { adminSetAccountType } from '@/lib/account-types';
import type { AccountStatus, AccountType } from '@/lib/types';

export const dynamic = 'force-dynamic';

// An admin fixing an account's type — the only way to change it once chosen. Logged with before and after.
export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const admin = await getAdminUser();
  if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { type?: AccountType | null; status?: AccountStatus | null } | null;
  if (!body || !('type' in body)) return NextResponse.json({ error: 'Choose an account type.' }, { status: 400 });
  const r = await adminSetAccountType(id, body.type ?? null, body.status ?? null, { id: admin.id, name: admin.name });
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
}
