import type { Metadata } from 'next';
import { requireAdmin } from '@/lib/auth';
import { getClaimableArtists, getPendingApplications, getRecentlyReviewedApplications } from '@/lib/account-types';
import AdminTabs from '@/components/AdminTabs';
import ApplicationReview from '@/components/ApplicationReview';
import { LocalDateTime } from '@/components/LocalTime';

export const metadata: Metadata = { title: { absolute: 'Applications — Scout' } };
export const dynamic = 'force-dynamic';

export default async function ApplicationsPage() {
  await requireAdmin();
  const [pending, reviewed, claimable] = await Promise.all([getPendingApplications(), getRecentlyReviewedApplications(), getClaimableArtists()]);
  return (
    <div className="space-y-6">
      <AdminTabs />
      <div>
        <h1 className="text-2xl font-bold">Artist &amp; Scout applications</h1>
        <p className="text-sm max-w-3xl" style={{ color: 'var(--text-faint)' }}>
          New players choose Trader, Artist or Scout once, and can&apos;t switch. Artists and Scouts wait here for approval and never trade.
          Approving an Artist who picked their NEXT profile hands them that profile. Someone turned down gets one choice: become a Trader.
          Every decision is in the audit log.
        </p>
      </div>
      {pending.length === 0 ? (
        <p className="card text-sm" style={{ color: 'var(--text-muted)' }}>No applications waiting.</p>
      ) : (
        <div className="space-y-4">
          {pending.map((a) => <ApplicationReview key={a.id} application={a} claimable={claimable} />)}
        </div>
      )}
      {reviewed.length > 0 && (
        <section className="card">
          <h2 className="text-lg font-semibold mb-3">Recently decided</h2>
          <table className="w-full text-sm">
            <tbody>
              {reviewed.map((a) => (
                <tr key={a.id} style={{ borderTop: '1px solid var(--border-soft)' }}>
                  <td className="py-2 pr-3">{a.user_name} <span style={{ color: 'var(--text-faint)' }}>· {a.kind === 'artist' ? 'Artist' : 'Scout'}</span></td>
                  <td className="py-2 pr-3" style={{ color: a.status === 'approved' ? 'var(--up)' : 'var(--down)' }}>{a.status}</td>
                  <td className="py-2 pr-3" style={{ color: 'var(--text-faint)' }}>{a.reviewer_name ?? '—'}{a.reviewed_at && <> · <LocalDateTime iso={a.reviewed_at} /></>}</td>
                  <td className="py-2" style={{ color: 'var(--text-muted)' }}>{a.review_note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
