import type { Metadata } from 'next';
import { requireAdmin } from '@/lib/auth';
import { getNextRoster } from '@/lib/next-roster';
import NextRosterManager from '@/components/NextRosterManager';
import RetireArtists from '@/components/RetireArtists';

export const metadata: Metadata = { title: { absolute: 'NEXT roster — Scout' } };
export const dynamic = 'force-dynamic';

export default async function NextRosterPage() {
  await requireAdmin();
  const roster = await getNextRoster();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">NEXT roster</h1>
        <p className="text-sm max-w-3xl" style={{ color: 'var(--text-faint)' }}>
          Which artists players can find and back on NEXT. Hiding an artist takes them off Discover, search, the Feed and
          collections, and stops new buys. Nothing is deleted: anyone still holding shares keeps the page and can sell.
          Relisting brings them back.
        </p>
      </div>
      <RetireArtists />
      <NextRosterManager roster={roster} />
    </div>
  );
}
