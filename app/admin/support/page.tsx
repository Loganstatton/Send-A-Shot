import type { Metadata } from 'next';
import { requireAdmin } from '@/lib/auth';
import { getSupportRequests } from '@/lib/support';
import SupportInbox from '@/components/SupportInbox';

export const metadata: Metadata = { title: { absolute: 'Support — Scout' } };
export const dynamic = 'force-dynamic';

export default async function AdminSupportPage() {
  await requireAdmin();
  const rows = await getSupportRequests();
  const open = rows.filter((r) => !r.handled_at).length;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Support</h1>
        <p className="text-sm" style={{ color: 'var(--text-faint)' }}>
          Messages from the public <a href="/support" className="underline">Support page</a> — {open} open. The Terms promise a reply within a day,
          and action on reports within 24 hours. Reports about a player can be acted on from <a href="/admin/feed-reports" className="underline">Reports</a> or <a href="/admin/users" className="underline">Users</a>.
        </p>
      </div>
      <SupportInbox initial={rows} />
    </div>
  );
}
