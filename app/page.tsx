import Link from 'next/link';
import type { Metadata } from 'next';
import { getAllArtists, getArtistLastActivityMap, getArtistsInPhotoBackoff, getArtistsInVideoBackoff, getDueFollowUps, getLatestSyncRun, getNewDiscoveryCandidateCount } from '@/lib/db';
import { redirect } from 'next/navigation';
import { getSessionUser, requireInternal } from '@/lib/auth';
import { breakoutScore } from '@/lib/scoring';
import RosterList from '@/components/RosterList';
import NeedsActionToday from '@/components/NeedsActionToday';
import SyncAllButton from '@/components/SyncAllButton';
import DeezerSyncButton from '@/components/DeezerSyncButton';
import YoutubeVideoSyncButton from '@/components/YoutubeVideoSyncButton';
import SoundchartsPhotoBackfillButton from '@/components/SoundchartsPhotoBackfillButton';
import NeedsYou from '@/components/scout/NeedsYou';
import { getPendingApplicationCount } from '@/lib/account-types';
import { getOpenRequestCount } from '@/lib/artist-requests';
import { getReportedProfileItems } from '@/lib/profile-social';
import { getErrorReportCount, getPendingArtistClaimCount, getReportedUserTakePosts } from '@/lib/db';

export const metadata: Metadata = { title: { absolute: 'Scout — Early Artist Discovery' } };
export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  // The site's front door: a signed-out visitor sees NEXT (which explains
  // itself and can be browsed without an account), not a login form.
  if (!(await getSessionUser())) redirect('/next');
  const me = await requireInternal();
  const isAdmin = me.role === 'admin';
  const lastActivity = await getArtistLastActivityMap();
  const artists = (await getAllArtists())
    .map((a) => ({ ...a, score: breakoutScore(a), last_activity_at: lastActivity.get(a.id) }))
    .sort((a, b) => b.score - a.score);
  const dueFollowUps = await getDueFollowUps();
  const newCandidateCount = await getNewDiscoveryCandidateCount();
  const lastSync = await getLatestSyncRun('soundcharts');
  const lastDeezerSync = await getLatestSyncRun('deezer');
  const lastVideoSync = await getLatestSyncRun('youtube_video');
  const videoBackoff = await getArtistsInVideoBackoff();
  const lastPhotoBackfill = await getLatestSyncRun('soundcharts_photo');
  const photoBackoff = await getArtistsInPhotoBackoff();

  const active = artists.filter((a) => a.stage !== 'passed');
  const fire = active.filter((a) => a.score >= 85).length;
  const watch = active.filter((a) => a.score >= 70 && a.score < 85).length;

  const counts = {
    candidates: newCandidateCount, claims: await getPendingArtistClaimCount(), requests: await getOpenRequestCount(),
    applications: isAdmin ? await getPendingApplicationCount() : 0,
    reports: isAdmin ? (await getReportedProfileItems()).length + (await getReportedUserTakePosts()).length : 0,
    errors: isAdmin ? await getErrorReportCount(24) : 0,
  };

  // Today: what's waiting on you first, then the artists. The sync buttons and their last-run notes, which used
  // to sit above everything, are tucked into "Data sync" (they also run every morning on their own).
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold m-0">Today</h1>
      <NeedsYou counts={counts} isAdmin={isAdmin} />

      <div className="flex items-center justify-between flex-wrap gap-3 pt-2">
        <div>
          <h2 className="text-xl font-bold m-0">Fastest Rising Artists</h2>
          <p className="text-sm" style={{ color: 'var(--text-faint)' }}>Sorted by Breakout Score. Get to them before anyone else does.</p>
        </div>
        <div className="flex gap-2">
          <div className="badge"><span className="num">{active.length}</span> tracked</div>
          <div className="badge" style={{ background: 'var(--fire-dim)', borderColor: 'var(--fire-line)', color: 'var(--fire)' }}>
            🔥 <span className="num">{fire}</span> ready to contact
          </div>
          <div className="badge" style={{ background: 'var(--accent-dim)', borderColor: 'var(--accent-line)', color: 'var(--accent)' }}>
            👀 <span className="num">{watch}</span> watching
          </div>
        </div>
      </div>

      <details className="card">
        <summary className="cursor-pointer text-sm font-semibold">Data sync <span className="font-normal" style={{ color: 'var(--text-faint)' }}>· runs every morning on its own; open to run it now or see the last results</span></summary>
      <div className="flex items-start justify-between flex-wrap gap-3 mt-4">
        <div className="flex flex-col items-start gap-2">
          <SyncAllButton />
          <DeezerSyncButton />
          <YoutubeVideoSyncButton />
          <SoundchartsPhotoBackfillButton />
        </div>
        <div className="text-right space-y-1">
          {lastSync && (
            <p className="num text-xs" style={{ color: 'var(--text-faint)' }}>
              Last Soundcharts sync: {new Date(lastSync.started_at).toLocaleString()} —{' '}
              {lastSync.status === 'failed'
                ? <span style={{ color: 'var(--down)' }}>failed: {lastSync.error}</span>
                : `checked ${lastSync.checked_count}, updated ${lastSync.updated_count}${lastSync.failed_count > 0 ? `, ${lastSync.failed_count} failed` : ''}`}
            </p>
          )}
          {lastDeezerSync && (
            <p className="num text-xs" style={{ color: 'var(--text-faint)' }}>
              Last Deezer sync: {new Date(lastDeezerSync.started_at).toLocaleString()} —{' '}
              {lastDeezerSync.status === 'failed'
                ? <span style={{ color: 'var(--down)' }}>failed: {lastDeezerSync.error}</span>
                : <>
                    checked {lastDeezerSync.checked_count}, updated {lastDeezerSync.updated_count}.
                    {(lastDeezerSync.no_match_count ?? 0) > 0 && ` ${lastDeezerSync.no_match_count} no Deezer match.`}
                    {(lastDeezerSync.error_count ?? 0) > 0 && (
                      <span style={{ color: 'var(--down)' }}>
                        {' '}{lastDeezerSync.error_count} lookup error{lastDeezerSync.error_count === 1 ? '' : 's'}
                        {lastDeezerSync.last_error ? ` (${lastDeezerSync.last_error})` : ''}.
                      </span>
                    )}
                  </>}
            </p>
          )}
          {lastVideoSync && (
            <p className="num text-xs" style={{ color: 'var(--text-faint)' }}>
              Last video backfill: {new Date(lastVideoSync.started_at).toLocaleString()} —{' '}
              {lastVideoSync.status === 'failed'
                ? <span style={{ color: 'var(--down)' }}>failed: {lastVideoSync.error}</span>
                : <>
                    checked {lastVideoSync.checked_count}, updated {lastVideoSync.updated_count}.
                    {(lastVideoSync.no_match_count ?? 0) > 0 && ` ${lastVideoSync.no_match_count} no video match.`}
                    {(lastVideoSync.error_count ?? 0) > 0 && (
                      <span style={{ color: 'var(--down)' }}>
                        {' '}{lastVideoSync.error_count} lookup error{lastVideoSync.error_count === 1 ? '' : 's'}
                        {lastVideoSync.last_error ? ` (${lastVideoSync.last_error})` : ''}.
                      </span>
                    )}
                    {/* "checked 0" alone reads as broken even though it usually
                        just means everything's already covered or in the
                        recheck backoff — say which, right where this is seen. */}
                    {lastVideoSync.checked_count === 0 && lastVideoSync.updated_count === 0 && videoBackoff.count > 0 && (
                      ` ${videoBackoff.count} artist(s) were checked recently with no match and are excluded until their recheck window opens.`
                    )}
                  </>}
            </p>
          )}
          {lastPhotoBackfill && (
            <p className="num text-xs" style={{ color: 'var(--text-faint)' }}>
              Last photo backfill: {new Date(lastPhotoBackfill.started_at).toLocaleString()} —{' '}
              {lastPhotoBackfill.status === 'failed'
                ? <span style={{ color: 'var(--down)' }}>failed: {lastPhotoBackfill.error}</span>
                : <>
                    checked {lastPhotoBackfill.checked_count}, updated {lastPhotoBackfill.updated_count}.
                    {(lastPhotoBackfill.no_match_count ?? 0) > 0 && ` ${lastPhotoBackfill.no_match_count} no photo match.`}
                    {(lastPhotoBackfill.error_count ?? 0) > 0 && (
                      <span style={{ color: 'var(--down)' }}>
                        {' '}{lastPhotoBackfill.error_count} lookup error{lastPhotoBackfill.error_count === 1 ? '' : 's'}
                        {lastPhotoBackfill.last_error ? ` (${lastPhotoBackfill.last_error})` : ''}.
                      </span>
                    )}
                    {lastPhotoBackfill.checked_count === 0 && lastPhotoBackfill.updated_count === 0 && photoBackoff.count > 0 && (
                      ` ${photoBackoff.count} artist(s) were checked recently with no match and are excluded until their recheck window opens.`
                    )}
                  </>}
            </p>
          )}
        </div>
      </div>
      </details>

      {active.length === 0 && (
        <div className="card text-center py-12">
          <p style={{ color: 'var(--text-muted)' }}>No artists tracked yet.</p>
          <Link href="/artists/new" className="btn btn-primary mt-4 inline-flex">+ Add your first artist</Link>
        </div>
      )}

      <NeedsActionToday initialFollowUps={dueFollowUps} newCandidateCount={newCandidateCount} />

      <RosterList artists={artists} />

      <div className="card text-sm" style={{ color: 'var(--text-muted)' }}>
        <p>
          <strong>Scout:</strong> internal tool for tracking emerging, unsigned artists and scoring
          their breakout potential before they build a professional team. This is a discovery/scoring
          tool, not a contract or payments system. Not visible to
          NEXT (public) users.
        </p>
      </div>
    </div>
  );
}
