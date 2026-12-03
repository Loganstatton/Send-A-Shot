import { NextResponse } from 'next/server';
import { getInternalUser } from '@/lib/auth';
import {
  completeDiscoveryRun, createDiscoveryRun, getKnownDiscoveryUuids, getKnownDiscoveryYoutubeChannelIds,
  getTrackedSoundchartsUuids, insertDiscoveryCandidate,
} from '@/lib/db';
import { notifyAdminsOfRunFailure } from '@/lib/ops-alerts';
import { estimatedScanQuota, pickScanGenres, youtubeDiscoverySource } from '@/lib/youtube-discovery';
import { getYoutubeQuotaStatus, youtubeConfigured } from '@/lib/youtube';
import { purgeExpiredYouTubeStats } from '@/lib/youtube-retention';

export const dynamic = 'force-dynamic';

// Same dual-auth pattern as /api/discovery/scan (the Soundcharts source): a
// logged-in internal session (the "Run YouTube scan now" button), or the
// shared CRON_SECRET for an external scheduler. A daily YouTube scan is
// enough per the roadmap — this doesn't need its own secret.
async function isAuthorized(req: Request): Promise<boolean> {
  const user = await getInternalUser();
  if (user) return true;
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && req.headers.get('x-cron-secret') === secret;
}

export async function POST(req: Request) {
  if (!(await isAuthorized(req))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  // First, and even if YouTube is no longer configured: clear statistics
  // older than YouTube's 30-day storage limit (lib/youtube-retention.ts).
  const purged = await purgeExpiredYouTubeStats();
  if (purged > 0) console.log(`[youtube-retention] cleared expired YouTube statistics on ${purged} candidate(s)`);

  if (!youtubeConfigured()) {
    return NextResponse.json({ error: 'YouTube is not configured on this server (set YOUTUBE_API_KEY).' }, { status: 503 });
  }

  // Optional { genres: [...] } (staff only, e.g. a smaller scan late in the day); the daily cron scans every genre.
  const body = (await req.json().catch(() => null)) as { genres?: unknown } | null;
  const genreKeys = Array.isArray(body?.genres) ? body.genres.filter((g): g is string => typeof g === 'string').slice(0, 20) : undefined;
  // Never start a scan the remaining quota can't finish: searches that fail half-way lose every candidate found.
  const needed = estimatedScanQuota(pickScanGenres(genreKeys));
  const quota = await getYoutubeQuotaStatus();
  if (quota.remaining < needed) {
    return NextResponse.json({
      error: `Not enough YouTube quota left today for this scan (needs about ${needed.toLocaleString('en-US')} units, ${quota.remaining.toLocaleString('en-US')} left). Scan fewer genres, or wait until midnight Pacific.`,
    }, { status: 429 });
  }

  const run = await createDiscoveryRun('youtube');

  try {
    const known = {
      soundchartsUuids: new Set([...await getTrackedSoundchartsUuids(), ...await getKnownDiscoveryUuids()]),
      youtubeChannelIds: await getKnownDiscoveryYoutubeChannelIds(),
    };
    const { candidates, searchedCount, quotaUsed, rejectionBreakdown } = await youtubeDiscoverySource.scan(known, { genres: genreKeys });

    // candidatesFound must reflect what actually made it into the queue,
    // not how many the scan scored — a scan can score 25 real candidates
    // and still insert 0 of them (a constraint violation, a schema bug),
    // and reporting the pre-insert count as success hides exactly that.
    let insertedCount = 0;
    let insertFailedCount = 0;
    let lastInsertError: string | undefined;
    for (const candidate of candidates) {
      // Belt-and-suspenders: the scan already dedupes within itself and
      // against known channels, but a duplicate insert (a race with
      // another run, a bug) should skip that one candidate, not blow up
      // an otherwise-good scan — see roadmap requirement that a YouTube
      // failure never crashes the whole thing.
      try {
        await insertDiscoveryCandidate({ ...candidate, discovery_run_id: run.id });
        insertedCount++;
      } catch (err: any) {
        insertFailedCount++;
        lastInsertError = err?.message;
        console.error('[youtube-discovery] failed to insert candidate', candidate.yt_channel_id, err?.message);
      }
    }

    await completeDiscoveryRun(run.id, { status: 'completed', searchedCount, candidatesFound: insertedCount, quotaUsed, rejectionBreakdown });
    return NextResponse.json({
      runId: run.id, searchedCount, candidatesFound: insertedCount, quotaUsed, rejectionBreakdown,
      insertFailedCount, lastInsertError,
    });
  } catch (err: any) {
    const message = err?.message ?? 'Unknown error during YouTube scan.';
    await completeDiscoveryRun(run.id, { status: 'failed', searchedCount: 0, candidatesFound: 0, error: message });
    await notifyAdminsOfRunFailure('YouTube discovery scan', message);
    return NextResponse.json({ error: message, runId: run.id }, { status: 500 });
  }
}
