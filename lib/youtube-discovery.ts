// Orchestrates one YouTube discovery scan: search several genre buckets
// for recent Music-category uploads, pull real stats for the videos/
// channels found, filter to genuine candidates via simple threshold gates,
// analyze top comments for genuine "how is this not viral" sentiment for
// context, then attempt a best-effort Soundcharts match/enrich. No blended
// score is computed anywhere in this flow — see lib/youtube-momentum.ts's
// file header for why. This is the only file that reads YouTube-scan env
// vars — lib/youtube.ts (API I/O) and lib/youtube-momentum.ts (pure signal
// computation) both stay env-free.
//
// Implements the DiscoverySource contract (lib/discovery-source.ts) so a
// future third source can follow the same shape.

import { NewDiscoveryCandidate } from './db';
import { DiscoveryRejectionBreakdown, DiscoveryScanOutcome, DiscoverySource, KnownIdentitySets } from './discovery-source';
import {
  computeYoutubeMetrics, detectHypeComments, HypeCommentAnalysis, looksLikeNonArtistChannel, looksLikeSomeoneElsesSong, MAX_CHANNEL_LIFETIME_VIEWS, passesCheapGates,
  youtubeFlaggedReason, YoutubeThresholds,
} from './youtube-momentum';
import { isUsOrUnknown } from './us-only';
import { getChannelsStats, getTopComments, getVideosStats, searchRecentMusicVideos, youtubeConfigured, type YoutubeChannelStats, type YoutubeVideoStats } from './youtube';
import { aiGeneratedReason } from './ai-music';
import { getArtistData, searchArtists, soundchartsConfigured } from './soundcharts';

// Genre keys a scan can be limited to via YOUTUBE_SCAN_GENRES (comma list).
// The query strings are intentionally simple text searches biased toward
// music uploads in that genre — YouTube's videoCategoryId=10 filter (see
// lib/youtube.ts) already restricts results to the Music category, so
// these don't need to be exhaustive.
export const DEFAULT_YOUTUBE_GENRES: Record<string, string> = {
  'hip-hop-rap': 'hip hop rap music',
  pop: 'pop music',
  rnb: 'r&b music',
  country: 'country music',
  'rock-alternative': 'rock alternative music',
  electronic: 'electronic music',
};

// US local scenes, searched in a separate scan (body { genres: ['scenes'] }, or individual keys). A genre search
// mostly surfaces whoever is already big; naming a city and "new song" surfaces local artists, and keeps the
// results American. Each key maps to the genre its candidates are filed under.
export const US_SCENE_SEARCHES: Record<string, [genre: string, query: string]> = {
  'scene-atlanta': ['hip-hop-rap', 'atlanta rapper new song'],
  'scene-houston': ['hip-hop-rap', 'houston rapper new song'],
  'scene-detroit': ['hip-hop-rap', 'detroit rapper new song'],
  'scene-atlanta-rnb': ['rnb', 'atlanta r&b singer new single'],
  'scene-nashville': ['country', 'nashville singer songwriter new song'],
  'scene-texas-country': ['country', 'texas country artist new song'],
  'scene-la-pop': ['pop', 'los angeles pop singer new single'],
  'scene-la-indie': ['rock-alternative', 'los angeles indie band new single'],
  'scene-brooklyn': ['rock-alternative', 'brooklyn indie artist new single'],
};

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

// Each genre is also searched with the wording real releases carry, because a plain "pop music" search returns
// mostly reviews, mixes and reaction videos that the official-release gate then throws away (about 3 in 4 hits
// in production scans). Same gates afterwards; this only finds more of what already qualifies. Each search costs
// 100 quota units: 6 genres × 3 searches ≈ 1,800 of YouTube's 10,000 free daily units.
// YOUTUBE_QUERY_SUFFIXES overrides the list ("|"-separated; an empty entry is the plain genre search).
function scanQuerySuffixes(): string[] {
  const raw = process.env.YOUTUBE_QUERY_SUFFIXES;
  if (raw == null) return ['', '"official music video"', '"official audio"'];
  const list = raw.split('|').map((x) => x.trim());
  return list.length > 0 ? list : [''];
}

// [genre, search text] for every search a scan runs: each genre with each suffix.
export function scanSearchQueries(genres: [string, string][] = scanGenres()): [string, string][] {
  return genres.flatMap(([genreKey, query]) => scanQuerySuffixes().map((suffix): [string, string] => [genreKey, suffix ? `${query} ${suffix}` : query]));
}

function scanGenres(): [string, string][] {
  const raw = process.env.YOUTUBE_SCAN_GENRES;
  if (!raw) return Object.entries(DEFAULT_YOUTUBE_GENRES);
  const keys = raw.split(',').map((k) => k.trim()).filter(Boolean);
  const entries = keys
    .filter((k) => DEFAULT_YOUTUBE_GENRES[k])
    .map((k): [string, string] => [k, DEFAULT_YOUTUBE_GENRES[k]]);
  return entries.length > 0 ? entries : Object.entries(DEFAULT_YOUTUBE_GENRES);
}

function scanThresholds(): YoutubeThresholds {
  return {
    minSubscribers: process.env.YOUTUBE_MIN_SUBSCRIBERS ? envInt('YOUTUBE_MIN_SUBSCRIBERS', 0) : undefined,
    maxSubscribers: process.env.YOUTUBE_MAX_SUBSCRIBERS ? envInt('YOUTUBE_MAX_SUBSCRIBERS', 0) : undefined,
  };
}

// Strips the noise that keeps an exact-name match from lining up: YouTube's
// auto-generated "Artist Name - Topic" channels (created from streaming
// metadata — extremely common for real recording artists), "VEVO"/
// "Official" suffixes, and punctuation/case differences.
function normalizeArtistName(name: string): string {
  return name
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\bvevo\b/gi, '')
    .replace(/\bofficial\b/gi, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

// Same suffixes as normalizeArtistName strips for matching, but kept
// presentable (spacing/casing preserved) — this becomes the candidate's
// actual `name`, so a raw "Artist Name - Topic" or "ArtistNameVEVO" isn't
// just ugly in the queue, it also breaks the Deezer top-song lookup on
// approval, which needs an exact (case-insensitive) name match.
function cleanChannelTitle(title: string): string {
  return title
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+vevo\b/gi, '')
    .replace(/\(\s*official[^)]*\)/gi, '')
    .replace(/\bofficial\s+(artist\s+)?channel\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || title; // never collapse to an empty string
}

type SoundchartsEnrichment = {
  soundcharts_uuid: string; followers_count?: number; growth_30d_pct?: number; photo_url?: string; location?: string;
};

// Best-effort only: a Soundcharts match improves a candidate but is never
// required (see file header / roadmap item 5). Only the two endpoints
// already confirmed working on this plan are used — search and
// artist-by-uuid (which includes the audience/spotify follow-up inside
// getArtistData). /top/artists (plan-restricted) is never called here.
async function matchAndEnrichWithSoundcharts(channelTitle: string): Promise<SoundchartsEnrichment | null> {
  if (!soundchartsConfigured()) return null;
  const searchResult = await searchArtists(channelTitle);
  if (!searchResult.ok) return null;

  const target = normalizeArtistName(channelTitle);
  const match = searchResult.data.find((hit) => normalizeArtistName(hit.name) === target);
  if (!match) return null;

  const dataResult = await getArtistData(match.uuid);
  if (!dataResult.ok) return null;

  return {
    soundcharts_uuid: match.uuid,
    followers_count: dataResult.data.followers_count,
    growth_30d_pct: dataResult.data.growth_velocity_pct,
    // getArtistData also returns photo/location — previously discarded
    // here, which meant even a successful Soundcharts match left a
    // YouTube-sourced candidate with no photo and no location, unlike a
    // Soundcharts-sourced one.
    photo_url: dataResult.data.photo_url,
    location: dataResult.data.location,
  };
}

// Roughly what a scan of these genres costs: 100 units per search, plus about 2 per candidate for statistics and
// comments (capped by maxCandidatesPerRun). Used to refuse a scan that would run out of quota half-way and lose
// everything it found.
export function estimatedScanQuota(genres: [string, string][] = scanGenres()): number {
  return scanSearchQueries(genres).length * 100 + 2 * envInt('YOUTUBE_MAX_CANDIDATES_PER_RUN', 25) + 20;
}
// The configured genres, or just the requested ones (unknown keys ignored).
// 'scenes' (or individual scene keys) picks the US local-scene searches instead; each returns [genre, query].
export function pickScanGenres(keys?: string[]): [string, string][] {
  const all = scanGenres();
  if (!keys || keys.length === 0) return all;
  const scenes = Object.entries(US_SCENE_SEARCHES).filter(([k]) => keys.includes('scenes') || keys.includes(k)).map(([, v]) => v);
  const picked = [...all.filter(([k]) => keys.includes(k)), ...scenes];
  return picked.length > 0 ? picked : all;
}

async function runYoutubeDiscoveryScan(known: KnownIdentitySets, opts: { genres?: string[] } = {}): Promise<DiscoveryScanOutcome> {
  if (!youtubeConfigured()) throw new Error('YouTube is not configured on this server.');

  // 50 is YouTube's own hard cap on results per search.list call, and
  // search.list is priced as a flat 100 quota units per call regardless
  // of how many results are requested — so defaulting to the max costs
  // nothing extra on the expensive part of the scan, it's strictly more
  // coverage per genre for the same price.
  const maxResultsPerGenre = envInt('YOUTUBE_MAX_RESULTS_PER_GENRE', 50);
  const publishedWithinDays = envInt('YOUTUBE_PUBLISHED_WITHIN_DAYS', 14);
  const maxCandidatesPerRun = envInt('YOUTUBE_MAX_CANDIDATES_PER_RUN', 25);
  const commentsPerCandidate = envInt('YOUTUBE_COMMENTS_PER_CANDIDATE', 20);
  const thresholds = scanThresholds();
  const publishedAfter = new Date(Date.now() - publishedWithinDays * 86_400_000).toISOString();

  let quotaUsed = 0;
  let searchedCount = 0;

  // 1. Search every configured genre bucket. Each call is 100 quota units
  // (YouTube's fixed cost, unrelated to result count) — the expensive part
  // of this scan, which is why genre count and results-per-genre are both
  // env-configurable (see README).
  const genres = pickScanGenres(opts.genres);
  const hitsByVideoId = new Map<string, { videoId: string; channelId: string; channelTitle: string; title: string; publishedAt: string; genre: string }>();
  const genreErrors: string[] = [];
  const searches = scanSearchQueries(genres);
  for (const [genreKey, query] of searches) {
    const result = await searchRecentMusicVideos(query, { publishedAfter, maxResults: maxResultsPerGenre });
    quotaUsed += 100;
    if (!result.ok) {
      // One genre failing (a transient error, a one-off quota hiccup)
      // shouldn't abort the whole scan — logged and tracked, not thrown,
      // unless it turns out every genre failed (see below).
      console.error('[youtube-discovery] search failed for genre', genreKey, result.error);
      genreErrors.push(result.error);
      continue;
    }
    for (const hit of result.data) {
      searchedCount++;
      if (!hitsByVideoId.has(hit.videoId)) {
        hitsByVideoId.set(hit.videoId, { videoId: hit.videoId, channelId: hit.channelId, channelTitle: hit.channelTitle, title: hit.title, publishedAt: hit.publishedAt, genre: genreKey });
      }
    }
  }
  // Every genre search failing (bad API key, YouTube outage) is a real
  // problem, not "nothing interesting today" — surface it as a failed run
  // instead of silently reporting 0 candidates found.
  if (searches.length > 0 && genreErrors.length === searches.length) {
    throw new Error(genreErrors[0]);
  }

  // 2. Keep only the highest-view video per channel — one candidate per
  // artist per run, and the DB's unique index on yt_channel_id would
  // reject a second insert for the same channel anyway. Also drops any
  // channel already sitting in the queue from a previous scan.
  const allHits = [...hitsByVideoId.values()].filter((h) => !known.youtubeChannelIds.has(h.channelId));
  if (allHits.length === 0) return { candidates: [], searchedCount, quotaUsed };

  // 3. Batched stats fetches — 1 quota unit per call regardless of how many
  // ids are batched in (up to 50), so every unique video/channel found
  // across all genres this run is fetched in the fewest possible calls.
  const videoIds = [...new Set(allHits.map((h) => h.videoId))];
  const channelIds = [...new Set(allHits.map((h) => h.channelId))];

  const videoStatsById = new Map<string, YoutubeVideoStats>();
  for (let i = 0; i < videoIds.length; i += 50) {
    const batch = videoIds.slice(i, i + 50);
    const result = await getVideosStats(batch);
    quotaUsed += 1;
    if (result.ok) for (const s of result.data) videoStatsById.set(s.videoId, s);
  }

  const channelStatsById = new Map<string, YoutubeChannelStats>();
  for (let i = 0; i < channelIds.length; i += 50) {
    const batch = channelIds.slice(i, i + 50);
    const result = await getChannelsStats(batch);
    quotaUsed += 1;
    if (result.ok) for (const s of result.data) channelStatsById.set(s.channelId, s);
  }

  // 4. One highest-view video per channel.
  const byChannel = new Map<string, typeof allHits[number]>();
  for (const hit of allHits) {
    const views = videoStatsById.get(hit.videoId)?.viewCount ?? 0;
    const existing = byChannel.get(hit.channelId);
    const existingViews = existing ? videoStatsById.get(existing.videoId)?.viewCount ?? 0 : -1;
    if (!existing || views > existingViews) byChannel.set(hit.channelId, hit);
  }

  // 5. Gate, then rank/cap. The three cheap gates (title pattern, view
  // count, subscriber band) are checked FIRST, with zero extra API calls —
  // only a candidate that already clears those gets a commentThreads.list
  // call spent on it (comments are read for context/hype examples, not to
  // decide qualification — see the file header and lib/youtube-momentum.ts).
  // Every non-passing candidate's reason gets counted instead of silently
  // discarded, so "found nothing" and "a threshold/data gap filtered
  // everything" never look the same.
  //
  // Ranking: no blended score to sort by anymore, and nothing here computes
  // one — see lib/youtube-momentum.ts's file header. Newest release first
  // is a simple, transparent tiebreak (not a formula over views/subs/rates)
  // for which qualifying candidates make the maxCandidatesPerRun cut; every
  // qualifying candidate still reaches the queue with its full raw numbers
  // for a Scout to judge directly.
  type Scored = {
    hit: typeof allHits[number]; viewCount: number; likeCount?: number; commentCount?: number;
    subscriberCount?: number; channelViewCount?: number; hype: HypeCommentAnalysis; country: string;
  };
  const scored: Scored[] = [];
  const rejectionBreakdown: DiscoveryRejectionBreakdown = {
    notOfficialRelease: 0, belowMinViews: 0, noSubscriberCount: 0, subscriberOutOfBand: 0,
    duplicateSoundchartsMatch: 0, notAnArtistChannel: 0, establishedChannel: 0, outsideUs: 0, aiGenerated: 0,
  };
  for (const hit of byChannel.values()) {
    const videoStats = videoStatsById.get(hit.videoId);
    const channelStats = channelStatsById.get(hit.channelId);
    if (!videoStats?.viewCount) continue; // stats fetch failed for this video — not a scored rejection, just missing data
    // Not an artist's own channel (label, compilation, lyrics, AI…), or already an established act.
    if (looksLikeNonArtistChannel(hit.channelTitle) || looksLikeSomeoneElsesSong(hit.channelTitle, videoStats.title ?? hit.title)) { rejectionBreakdown.notAnArtistChannel!++; continue; }
    if ((channelStats?.viewCount ?? 0) > MAX_CHANNEL_LIFETIME_VIEWS) { rejectionBreakdown.establishedChannel!++; continue; }
    // US-only for now: a channel that says it's from another country is skipped. One that doesn't say is kept,
    // marked "country not listed" in the queue for the reviewer to judge.
    if (!isUsOrUnknown(channelStats?.country)) { rejectionBreakdown.outsideUs!++; continue; }
    // AI-generated music that says so anywhere YouTube shows it (lib/ai-music.ts).
    if (aiGeneratedReason({ channelTitle: hit.channelTitle, channelDescription: channelStats?.description, videoTitle: videoStats.title ?? hit.title,
      videoDescription: videoStats.description, tags: videoStats.tags, containsSyntheticMedia: videoStats.containsSyntheticMedia })) { rejectionBreakdown.aiGenerated!++; continue; }

    const cheapGate = passesCheapGates(
      { title: hit.title, viewCount: videoStats.viewCount, channelSubscriberCount: channelStats?.subscriberCount },
      thresholds
    );
    if (cheapGate !== 'passes') {
      if (cheapGate === 'not_official_release') rejectionBreakdown.notOfficialRelease++;
      else if (cheapGate === 'below_min_views') rejectionBreakdown.belowMinViews++;
      else if (cheapGate === 'no_subscriber_count') rejectionBreakdown.noSubscriberCount++;
      else if (cheapGate === 'subscriber_out_of_band') rejectionBreakdown.subscriberOutOfBand++;
      continue;
    }

    // Only reached by candidates that already clear the gates.
    const commentsResult = await getTopComments(hit.videoId, commentsPerCandidate);
    quotaUsed += 1;
    const hype = commentsResult.ok
      ? detectHypeComments(commentsResult.data)
      : { hypeCommentRate: undefined, commentsAnalyzed: 0, examples: [] };

    scored.push({
      hit, viewCount: videoStats.viewCount, likeCount: videoStats.likeCount, commentCount: videoStats.commentCount,
      subscriberCount: channelStats?.subscriberCount, channelViewCount: channelStats?.viewCount, hype,
      country: channelStats?.country ?? '',
    });
  }
  scored.sort((a, b) => new Date(b.hit.publishedAt).getTime() - new Date(a.hit.publishedAt).getTime());
  const top = scored.slice(0, maxCandidatesPerRun);

  // 6. Best-effort Soundcharts match/enrich — never blocks a candidate.
  const candidates: NewDiscoveryCandidate[] = [];
  for (const s of top) {
    const inputs = {
      viewCount: s.viewCount, likeCount: s.likeCount, commentCount: s.commentCount,
      publishedAt: s.hit.publishedAt, channelSubscriberCount: s.subscriberCount, hypeCommentRate: s.hype.hypeCommentRate,
    };
    const metrics = computeYoutubeMetrics(inputs);
    const enrichment = await matchAndEnrichWithSoundcharts(s.hit.channelTitle).catch(() => null);

    // The channel itself was never seen before (that's the earlier
    // known.youtubeChannelIds gate), but the artist behind it might be —
    // this is only discoverable now, after enrichment resolves a
    // Soundcharts identity. Without this check, the same real artist could
    // pick up a second candidate row (and get re-reviewed, possibly
    // un-passed) just because YouTube's search surfaced a different upload
    // of theirs than whatever channel/video first got them tracked.
    if (enrichment?.soundcharts_uuid && known.soundchartsUuids.has(enrichment.soundcharts_uuid)) {
      rejectionBreakdown.duplicateSoundchartsMatch++;
      continue;
    }

    const bestExample = s.hype.examples[0];

    candidates.push({
      source: 'youtube',
      name: cleanChannelTitle(s.hit.channelTitle),
      photo_url: enrichment?.photo_url,
      country: enrichment?.location,
      soundcharts_uuid: enrichment?.soundcharts_uuid,
      followers_count: enrichment?.followers_count,
      growth_30d_pct: enrichment?.growth_30d_pct,
      yt_video_id: s.hit.videoId,
      yt_channel_id: s.hit.channelId,
      yt_channel_title: s.hit.channelTitle,
      yt_genre: s.hit.genre,
      yt_view_count: s.viewCount,
      yt_like_count: s.likeCount,
      yt_comment_count: s.commentCount,
      yt_published_at: s.hit.publishedAt,
      yt_channel_subscriber_count: s.subscriberCount,
      yt_channel_view_count: s.channelViewCount,
      yt_channel_country: s.country,
      yt_views_per_day: metrics.viewsPerDay,
      yt_like_rate: metrics.likeRate,
      yt_comment_rate: metrics.commentRate,
      yt_views_per_subscriber: metrics.viewsPerSubscriber,
      yt_hype_comment_rate: s.hype.hypeCommentRate,
      yt_comments_analyzed: s.hype.commentsAnalyzed,
      yt_example_comment_1: bestExample?.text,
      yt_example_comment_1_likes: bestExample?.likeCount,
      yt_example_comment_2: s.hype.examples[1]?.text,
      yt_example_comment_2_likes: s.hype.examples[1]?.likeCount,
      flagged_reason: youtubeFlaggedReason(inputs, metrics, bestExample),
    });
  }

  return { candidates, searchedCount, quotaUsed, rejectionBreakdown };
}

export const youtubeDiscoverySource: DiscoverySource = {
  key: 'youtube',
  scan: runYoutubeDiscoveryScan,
};
