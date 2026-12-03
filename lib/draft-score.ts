import { breakoutScore } from './scoring';
import { SCORE_WEIGHTS, type DiscoveryCandidate, type ScoreInputs } from './types';

// A starting point for a new candidate's NEXT Score, for a person to review before approving — never shown to
// players and never applied on its own. Four factors can be read fairly from the public YouTube numbers the
// discovery scan already collects; the other four (talent, brand, consistency, professionalism) need someone to
// listen and look, so they start at a neutral 5 marked "needs a listen". Whole numbers 0–10, like the Scout
// rating form. Each data factor carries the reason, so the reviewer can see why and overrule it.
export type DraftBasis = { from: 'data' | 'listen'; reason: string };
export type DraftScore = { ratings: ScoreInputs; basis: Record<keyof ScoreInputs, DraftBasis>; score: number; dataFactors: number };

const clamp = (n: number) => Math.max(0, Math.min(10, Math.round(n)));
const band = (v: number, steps: [number, number][], below: number) => { for (const [min, r] of steps) if (v >= min) return r; return below; };
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const n = (x: number) => Math.round(x).toLocaleString('en-US');

export function draftScore(c: DiscoveryCandidate): DraftScore {
  const ratings = { music_talent: 5, growth_velocity: 5, engagement_quality: 5, original_song_response: 5, brand_personality: 5, content_consistency: 5, commercial_potential: 5, professionalism: 5 } as ScoreInputs;
  const basis = {
    music_talent: { from: 'listen', reason: 'Needs a listen: data can’t judge the music itself.' },
    brand_personality: { from: 'listen', reason: 'Needs a look at their channel and socials.' },
    content_consistency: { from: 'listen', reason: 'Needs a check of how often they release and post.' },
    professionalism: { from: 'listen', reason: 'Needs a look at how they present and run their releases.' },
    growth_velocity: { from: 'listen', reason: 'No growth data for this candidate.' },
    engagement_quality: { from: 'listen', reason: 'No engagement data for this candidate.' },
    original_song_response: { from: 'listen', reason: 'No view data for this release.' },
    commercial_potential: { from: 'listen', reason: 'No audience-size data for this candidate.' },
  } as Record<keyof ScoreInputs, DraftBasis>;

  // Audience growth: how far this release travels beyond the existing audience (views per subscriber), nudged by
  // Spotify follower growth when Soundcharts matched the artist.
  if (c.yt_views_per_subscriber != null) {
    let r = band(c.yt_views_per_subscriber, [[3, 9], [1.5, 8], [0.8, 7], [0.4, 6], [0.2, 5], [0.1, 4]], 3);
    let why = `This release reached ${c.yt_views_per_subscriber.toFixed(2)}× the channel's subscribers`;
    if (c.growth_30d_pct != null) {
      r += c.growth_30d_pct >= 50 ? 1 : c.growth_30d_pct >= 20 ? 0.5 : c.growth_30d_pct < 0 ? -1 : 0;
      why += `; Spotify followers ${c.growth_30d_pct >= 0 ? '+' : ''}${Math.round(c.growth_30d_pct)}% in 30 days`;
    }
    ratings.growth_velocity = clamp(r); basis.growth_velocity = { from: 'data', reason: why + '.' };
  }
  // Engagement: likes per view (2–5% is typical on YouTube), comments per view, and how many comments are excited.
  if (c.yt_like_rate != null) {
    let r = band(c.yt_like_rate, [[0.08, 9], [0.05, 8], [0.035, 7], [0.025, 6], [0.015, 5], [0.008, 4]], 3);
    let why = `${pct(c.yt_like_rate)} of viewers liked it`;
    if (c.yt_comment_rate != null) { r += c.yt_comment_rate >= 0.005 ? 0.5 : c.yt_comment_rate < 0.0005 ? -0.5 : 0; why += `, ${pct(c.yt_comment_rate)} commented`; }
    if (c.yt_hype_comment_rate != null && (c.yt_comments_analyzed ?? 0) >= 5) { r += c.yt_hype_comment_rate >= 0.3 ? 0.5 : 0; why += `, ${pct(c.yt_hype_comment_rate)} of comments enthusiastic`; }
    ratings.engagement_quality = clamp(r); basis.engagement_quality = { from: 'data', reason: why + '.' };
  }
  // Response to the song: views per day on this official release, plus comment enthusiasm.
  if (c.yt_views_per_day != null) {
    let r = band(c.yt_views_per_day, [[50_000, 9], [10_000, 8], [3_000, 7], [1_000, 6], [300, 5], [100, 4]], 3);
    let why = `About ${n(c.yt_views_per_day)} views a day on this release`;
    if (c.yt_hype_comment_rate != null && (c.yt_comments_analyzed ?? 0) >= 10) {
      r += c.yt_hype_comment_rate >= 0.3 ? 0.5 : c.yt_hype_comment_rate < 0.05 ? -0.5 : 0;
      why += `; ${pct(c.yt_hype_comment_rate)} of ${c.yt_comments_analyzed} comments enthusiastic`;
    }
    ratings.original_song_response = clamp(r); basis.original_song_response = { from: 'data', reason: why + '.' };
  }
  // Commercial reach: the size of the audience they already have (the larger of YouTube subscribers and Spotify followers).
  const audience = Math.max(c.yt_channel_subscriber_count ?? 0, c.followers_count ?? 0);
  if (audience > 0) {
    ratings.commercial_potential = band(audience, [[500_000, 8], [100_000, 7], [30_000, 6], [10_000, 5], [3_000, 4]], 3);
    basis.commercial_potential = { from: 'data', reason: `An existing audience of about ${n(audience)}.` };
  }
  const dataFactors = (Object.keys(basis) as (keyof ScoreInputs)[]).filter((k) => basis[k].from === 'data').length;
  return { ratings, basis, score: breakoutScore(ratings), dataFactors };
}

// The approval form's ratings, checked: every factor present, a whole number 0–10.
export function parseRatings(input: unknown): ScoreInputs | null {
  if (!input || typeof input !== 'object') return null;
  const out = {} as ScoreInputs;
  for (const k of Object.keys(SCORE_WEIGHTS) as (keyof ScoreInputs)[]) {
    const v = Number((input as Record<string, unknown>)[k]);
    if (!Number.isFinite(v) || v < 0 || v > 10) return null;
    out[k] = Math.round(v);
  }
  return out;
}
