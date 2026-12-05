// The Notification center's composition layer: every notification is
// computed fresh, on every call, from data this app already tracks
// (score_history, next_price_history, next_founding_believers, portfolio
// value, leaderboard rank) — there is no persisted "notifications" table
// and no cron job writing rows into one. That means a server restart or a
// skipped scheduled run can never leave a stale or duplicated notification
// behind; the only thing actually persisted is which notification keys the
// user has already seen (lib/db.ts's notification_reads table).
//
// The tradeoff: a few of these are inherently state-based rather than
// event-based (Undervalued/Overheated, for instance) because there's no
// snapshot log of "was it different a moment ago" to compare against.
// Those use a key that changes only when the underlying state changes
// (e.g. the tone itself, or the day), so re-viewing the same true state
// doesn't re-surface it as new, but a genuine change does.

import { Artist, FavoriteGenre, FoundingBelieverRecord, User, WatchlistEntry } from './types';
import {
  getFavoriteGenres, getFoundingBelieverCountsForArtists, getFoundingBelieverRecordsForUser, getNewArtistsThisWeek,
  getNextMarket, getPortfolioValue, getRankMovementsCached, getReadNotificationKeys, getScoreHistories, getUserWatchlist,
  setNotificationsEmailedThrough, valueAtOrBefore,
} from './db';
import { getGenrePrefs, matchesGenrePrefs } from './genre-prefs';
import { ALERT_PRICE_PCT_THRESHOLD, ALERT_SCORE_THRESHOLD, changePctForWindow, marketSentiment } from './next-market';
import { emailConfigured, sendEmail } from './email';
import { db } from './pg';
import { getWeeklyChallenges, STREAK_MIN, weekStartUtc } from './challenges';
import { getSocialActivityFor } from './profile-social';
import { getRetirementPayoutsFor } from './artist-retirement';

export type NotificationKind =
  | 'watchlist_score' | 'watchlist_price' | 'watchlist_growth' | 'watchlist_sentiment' | 'watchlist_trending'
  | 'new_artist_genre' | 'founding_believer_milestone' | 'portfolio_milestone' | 'leaderboard_rank'
  | 'league_joined' | 'artist_update' | 'challenge_week' | 'challenge_streak'
  | 'profile_comment' | 'profile_follower' | 'profile_post' | 'artist_retired';

export type NotificationCategory =
  | 'watchlist_moves' | 'new_artists' | 'founding_believer' | 'portfolio_milestones' | 'leaderboard_rank' | 'social' | 'challenges';

const CATEGORY_BY_KIND: Record<NotificationKind, NotificationCategory> = {
  watchlist_score: 'watchlist_moves',
  watchlist_price: 'watchlist_moves',
  watchlist_growth: 'watchlist_moves',
  watchlist_sentiment: 'watchlist_moves',
  watchlist_trending: 'watchlist_moves',
  new_artist_genre: 'new_artists',
  founding_believer_milestone: 'founding_believer',
  portfolio_milestone: 'portfolio_milestones',
  leaderboard_rank: 'leaderboard_rank',
  league_joined: 'social',
  artist_update: 'social',
  challenge_week: 'challenges',
  challenge_streak: 'challenges',
  profile_comment: 'social',
  profile_follower: 'social',
  profile_post: 'social',
  artist_retired: 'portfolio_milestones',
};

export type Notification = {
  key: string;
  kind: NotificationKind;
  category: NotificationCategory;
  message: string;
  artistId?: number;
  href?: string;       // where the notification leads, when it isn't an artist page
  occurredAt: string;
  read: boolean;
};

const TRENDING_TOP_N = 5;
const TRENDING_WINDOW_HOURS = 24;
// Descending so the loop below finds the HIGHEST tier reached first — an
// artist that's grown to 100 backers should report "crossed 100," not stop
// at the first (lowest) tier it also technically passed on the way there.
const FOUNDING_BELIEVER_MILESTONES = [1000, 500, 250, 100, 50, 25, 10];
// Ordered so the loop always finds the deepest tier reached first: biggest
// gain checked first on the way up, biggest loss checked first on the way
// down — a -30% return should report the -25% tier, not stop at -10%.
const PORTFOLIO_MILESTONE_TIERS = [100, 50, 25, 10, -50, -25, -10];

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

async function watchlistNotifications(watchlist: WatchlistEntry[], trendingIds: Set<number>): Promise<Notification[]> {
  const notifications: Notification[] = [];
  const scoreHistories = await getScoreHistories(watchlist.filter((e) => e.alertsEnabled).map((e) => e.artist.id));
  for (const entry of watchlist) {
    if (!entry.alertsEnabled) continue;
    const { artist, score, priceCents } = entry;

    const scoreHistory = scoreHistories.get(artist.id) ?? [];
    const latestSnapshot = scoreHistory[scoreHistory.length - 1];
    if (latestSnapshot && entry.scoreAtWatch != null) {
      const scoreDelta = Math.round((score - entry.scoreAtWatch) * 10) / 10;
      if (Math.abs(scoreDelta) >= ALERT_SCORE_THRESHOLD) {
        notifications.push({
          key: `watchlist_score:${artist.id}:${latestSnapshot.id}`,
          kind: 'watchlist_score',
          category: 'watchlist_moves',
          message: `${artist.name}'s NEXT Score ${scoreDelta >= 0 ? 'jumped' : 'dropped'} ${scoreDelta >= 0 ? '+' : ''}${scoreDelta.toFixed(1)} since you added it.`,
          artistId: artist.id,
          occurredAt: latestSnapshot.recorded_at,
          read: false,
        });
      }

      const priorGrowthPct = valueAtOrBefore(scoreHistory, entry.watchedAt, (s) => s.recorded_at)?.growth_velocity_pct;
      const currentGrowthPct = latestSnapshot.growth_velocity_pct;
      if (priorGrowthPct != null && currentGrowthPct != null) {
        const growthDelta = Math.round((currentGrowthPct - priorGrowthPct) * 10) / 10;
        if (growthDelta >= ALERT_SCORE_THRESHOLD) {
          notifications.push({
            key: `watchlist_growth:${artist.id}:${latestSnapshot.id}`,
            kind: 'watchlist_growth',
            category: 'watchlist_moves',
            message: `${artist.name} is showing a real growth spike — 30D growth is up ${growthDelta >= 0 ? '+' : ''}${growthDelta.toFixed(1)}pts since you added it.`,
            artistId: artist.id,
            occurredAt: latestSnapshot.recorded_at,
            read: false,
          });
        }
      }
    }

    if (entry.priceAtWatchCents != null && entry.priceAtWatchCents !== 0) {
      const priceDeltaPct = Math.round(((priceCents - entry.priceAtWatchCents) / entry.priceAtWatchCents) * 1000) / 10;
      if (Math.abs(priceDeltaPct) >= ALERT_PRICE_PCT_THRESHOLD) {
        const latestPricePoint = entry.priceHistory[entry.priceHistory.length - 1];
        notifications.push({
          key: `watchlist_price:${artist.id}:${latestPricePoint?.recorded_at ?? entry.watchedAt}`,
          kind: 'watchlist_price',
          category: 'watchlist_moves',
          message: `${artist.name}'s NEXT Price ${priceDeltaPct >= 0 ? 'is up' : 'is down'} ${priceDeltaPct >= 0 ? '+' : ''}${priceDeltaPct.toFixed(1)}% since you added it.`,
          artistId: artist.id,
          occurredAt: latestPricePoint?.recorded_at ?? entry.watchedAt,
          read: false,
        });
      }
    }

    const sentiment = marketSentiment(score, priceCents, artist.next_listing_rule);
    if (sentiment.tone !== 'fair') {
      notifications.push({
        key: `watchlist_sentiment:${artist.id}:${sentiment.tone}`,
        kind: 'watchlist_sentiment',
        category: 'watchlist_moves',
        message: sentiment.tone === 'undervalued'
          ? `Our Scouts now rate ${artist.name} higher than the market — Score is running ahead of Price.`
          : `The market has moved ahead of our Scouts on ${artist.name} — Price is running ahead of Score.`,
        artistId: artist.id,
        occurredAt: new Date().toISOString(),
        read: false,
      });
    }

    if (trendingIds.has(artist.id)) {
      notifications.push({
        key: `watchlist_trending:${artist.id}:${todayKey()}`,
        kind: 'watchlist_trending',
        category: 'watchlist_moves',
        message: `${artist.name} is one of today's biggest movers on NEXT.`,
        artistId: artist.id,
        occurredAt: new Date().toISOString(),
        read: false,
      });
    }
  }
  return notifications;
}

// "Your genres" = the genres you've backed most, plus the ones you picked
// yourself in onboarding or Settings.
function newArtistNotifications(favoriteGenres: FavoriteGenre[], pickedGenres: string[], newArtists: Artist[]): Notification[] {
  const genres = new Set(favoriteGenres.map((g) => g.genre));
  if (genres.size === 0 && pickedGenres.length === 0) return [];
  return newArtists
    .filter((a) => a.genre && (genres.has(a.genre) || matchesGenrePrefs(a.genre, pickedGenres)))
    .map((a) => ({
      key: `new_artist_genre:${a.id}`,
      kind: 'new_artist_genre' as const,
      category: 'new_artists' as const,
      message: `A new ${a.genre} artist joined NEXT this week: ${a.name}.`,
      artistId: a.id,
      occurredAt: a.created_at,
      read: false,
    }));
}

async function foundingBelieverNotifications(records: (FoundingBelieverRecord & { artist_name: string })[]): Promise<Notification[]> {
  const notifications: Notification[] = [];
  const counts = await getFoundingBelieverCountsForArtists(records.map((r) => r.artist_id));
  for (const record of records) {
    const currentCount = counts.get(record.artist_id) ?? 0;
    for (const tier of FOUNDING_BELIEVER_MILESTONES) {
      // Only tiers reached AFTER this user backed the artist — otherwise a
      // late Founding Believer would get credited with milestones the
      // artist had already passed before they ever showed up.
      if (tier > record.discovery_rank && tier <= currentCount) {
        notifications.push({
          key: `founding_believer_milestone:${record.artist_id}:${tier}`,
          kind: 'founding_believer_milestone',
          category: 'founding_believer',
          message: `${record.artist_name} just crossed ${tier} backers — you were Founding Believer #${record.discovery_rank}.`,
          artistId: record.artist_id,
          occurredAt: new Date().toISOString(),
          read: false,
        });
        break; // one notification per artist — the highest tier reached, not every tier on the way up
      }
    }
  }
  return notifications;
}

function portfolioMilestoneNotifications(totalReturnPct: number): Notification[] {
  for (const tier of PORTFOLIO_MILESTONE_TIERS) {
    const reached = tier >= 0 ? totalReturnPct >= tier : totalReturnPct <= tier;
    if (reached) {
      return [{
        key: `portfolio_milestone:${tier}`,
        kind: 'portfolio_milestone',
        category: 'portfolio_milestones',
        message: `Your portfolio has ${tier >= 0 ? 'returned' : 'fallen'} ${tier >= 0 ? '+' : ''}${tier}% all-time.`,
        occurredAt: new Date().toISOString(),
        read: false,
      }];
    }
  }
  return [];
}

function leaderboardRankNotification(rankChange: number | null): Notification[] {
  if (!rankChange) return [];
  return [{
    key: `leaderboard_rank:${todayKey()}`,
    kind: 'leaderboard_rank',
    category: 'leaderboard_rank',
    message: `You've ${rankChange > 0 ? 'climbed' : 'dropped'} ${Math.abs(rankChange)} spot${Math.abs(rankChange) === 1 ? '' : 's'} on the Leaderboard this week.`,
    occurredAt: new Date().toISOString(),
    read: false,
  }];
}

const SOCIAL_WINDOW_DAYS = 14;

// Someone joined a league this player runs.
async function leagueJoinNotifications(userId: number): Promise<Notification[]> {
  const since = new Date(Date.now() - SOCIAL_WINDOW_DAYS * 86_400_000).toISOString();
  const rows = (await db.prepare(`
    SELECT l.id AS league_id, l.name AS league_name, u.id AS member_id, u.name AS member_name, m.joined_at
    FROM next_league_members m
    JOIN next_leagues l ON l.id = m.league_id
    JOIN users u ON u.id = m.user_id
    WHERE l.owner_id = ? AND m.user_id <> ? AND m.joined_at >= ?
  `).all(userId, userId, since)) as { league_id: number; league_name: string; member_id: number; member_name: string; joined_at: string }[];
  return rows.map((r) => ({
    key: `league_joined:${r.league_id}:${r.member_id}`,
    kind: 'league_joined' as const,
    category: 'social' as const,
    message: `${r.member_name} joined your league ${r.league_name}.`,
    occurredAt: r.joined_at,
    read: false,
  }));
}

// A claimed artist this player backs or watches posted an update.
async function artistUpdateNotifications(userId: number): Promise<Notification[]> {
  const since = new Date(Date.now() - SOCIAL_WINDOW_DAYS * 86_400_000).toISOString();
  const rows = (await db.prepare(`
    SELECT f.id, f.artist_id, f.created_at, a.name AS artist_name
    FROM feed_events f JOIN artists a ON a.id = f.artist_id
    WHERE f.event_type = 'artist_update' AND f.created_at >= ?
      AND (f.artist_id IN (SELECT artist_id FROM next_holdings WHERE user_id = ? AND shares > 0)
        OR f.artist_id IN (SELECT artist_id FROM next_watchlist WHERE user_id = ?))
  `).all(since, userId, userId)) as { id: number; artist_id: number; created_at: string; artist_name: string }[];
  return rows.map((r) => ({
    key: `artist_update:${r.id}`,
    kind: 'artist_update' as const,
    category: 'social' as const,
    message: `${r.artist_name} posted an update.`,
    artistId: r.artist_id,
    occurredAt: r.created_at,
    read: false,
  }));
}

// Artist and Scout profiles (lib/profile-social.ts): comments on your posts, new followers, and new posts from
// the Artists and Scouts you follow.
async function profileNotifications(userId: number): Promise<Notification[]> {
  const since = new Date(Date.now() - SOCIAL_WINDOW_DAYS * 86_400_000).toISOString();
  const { comments, followers, posts } = await getSocialActivityFor(userId, since);
  return [
    ...comments.map((c) => ({
      key: `profile_comment:${c.id}`, kind: 'profile_comment' as const, category: 'social' as const,
      message: `${c.user_name} commented on your post.`, href: `/next/profile/${userId}`, occurredAt: c.created_at, read: false,
    })),
    ...followers.map((f) => ({
      key: `profile_follower:${f.follower_id}`, kind: 'profile_follower' as const, category: 'social' as const,
      message: `${f.user_name} started following you.`, href: `/next/profile/${f.follower_id}`, occurredAt: f.created_at, read: false,
    })),
    ...posts.map((p) => ({
      key: `profile_post:${p.id}`, kind: 'profile_post' as const, category: 'social' as const,
      message: `${p.author_name} posted on their ${p.account_type === 'artist' ? 'Artist profile' : p.account_type === 'scout' ? 'Scout profile' : 'profile'}.`,
      href: `/next/profile/${p.author_id}`, occurredAt: p.created_at, read: false,
    })),
  ];
}

// Weekly challenges: last week's result (only if the player did any), and —
// on the weekend only, and only for a player with a streak to keep — a
// plain note of how many are left. Never more than one of each per week.
export async function challengeNotifications(userId: number, now = new Date()): Promise<Notification[]> {
  const out: Notification[] = [];
  const thisWeek = weekStartUtc(now);
  const lastWeek = await getWeeklyChallenges(userId, new Date(thisWeek.getTime() - 86_400_000));
  if (lastWeek.completedCount > 0) {
    out.push({
      key: `challenge_week:${lastWeek.weekStart}`,
      kind: 'challenge_week',
      category: 'challenges',
      message: `Last week you completed ${lastWeek.completedCount} of ${lastWeek.challenges.length} weekly challenges${lastWeek.streakWeeks > 0 ? ` — a ${lastWeek.streakWeeks}-week streak` : ''}.`,
      occurredAt: thisWeek.toISOString(),
      read: false,
    });
  }
  const day = now.getUTCDay();
  if (day === 6 || day === 0) {
    const current = await getWeeklyChallenges(userId, now);
    if (current.streakWeeks > 0 && current.completedCount < STREAK_MIN) {
      const left = STREAK_MIN - current.completedCount;
      out.push({
        key: `challenge_streak:${current.weekStart}`,
        kind: 'challenge_streak',
        category: 'challenges',
        message: `${left} more weekly ${left === 1 ? 'challenge' : 'challenges'} keeps your ${current.streakWeeks}-week streak. They reset Monday 00:00 UTC.`,
        occurredAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString(),
        read: false,
      });
    }
  }
  return out;
}

export async function getNotificationsForUser(user: User): Promise<Notification[]> {
  const watchlist = user.notify_watchlist_moves ? await getUserWatchlist(user.id) : [];

  let trendingIds = new Set<number>();
  if (watchlist.length > 0) {
    const market = await getNextMarket();
    trendingIds = new Set(
      [...market]
        .map((row) => ({ id: row.artist.id, changePct: changePctForWindow(row.priceCents, row.priceHistory, TRENDING_WINDOW_HOURS) }))
        .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
        .slice(0, TRENDING_TOP_N)
        .map((m) => m.id)
    );
  }

  let all: Notification[] = [];
  if (user.notify_watchlist_moves) all = all.concat(await watchlistNotifications(watchlist, trendingIds));
  if (user.notify_new_artists) {
    all = all.concat(newArtistNotifications(await getFavoriteGenres(user.id), await getGenrePrefs(user.id), await getNewArtistsThisWeek(7)));
  }
  if (user.notify_founding_believer) all = all.concat(await foundingBelieverNotifications(await getFoundingBelieverRecordsForUser(user.id)));
  if (user.notify_portfolio_milestones) all = all.concat(portfolioMilestoneNotifications((await getPortfolioValue(user.id)).totalReturnPct));
  if (user.notify_leaderboard_rank) all = all.concat(leaderboardRankNotification((await getRankMovementsCached())[user.id] ?? null));
  if (user.notify_social !== false) {
    all = all.concat(await leagueJoinNotifications(user.id), await artistUpdateNotifications(user.id), await profileNotifications(user.id));
  }
  if (user.notify_challenges !== false) all = all.concat(await challengeNotifications(user.id));
  // Always shown, whatever the settings: it's a change to their Credits (lib/artist-retirement.ts).
  for (const r of await getRetirementPayoutsFor(user.id)) {
    all.push({
      key: `artist_retired:${r.artist_id}`, kind: 'artist_retired', category: 'portfolio_milestones', artistId: r.artist_id, href: '/next/portfolio',
      message: `${r.artist_name} has left NEXT (only artists who join NEXT themselves are listed now). Your shares were bought back at their full current value: ${(r.amount_cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Credits are back in your balance.`,
      occurredAt: r.created_at, read: false,
    });
  }

  const readKeys = await getReadNotificationKeys(user.id);
  all.forEach((n) => { n.read = readKeys.has(n.key); });
  all.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
  return all;
}

// Sends a digest email of whatever's new since notifications_emailed_through
// (a cursor, not a per-item send log — see that column's comment in
// lib/db.ts). Called from the notification center page itself rather than
// a scheduled job: this app has no background job runner (see the alert
// flag on Watchlist and the rank-movement math on Leaderboard for the same
// constraint handled the same way — compute on demand instead of relying
// on a cron), so "next time the user actually looks" is the trigger. A
// no-op whenever email isn't configured, same as every other email this
// app sends — nothing here requires it to arrive.
export async function maybeSendNotificationDigestEmail(user: User, notifications: Notification[]): Promise<void> {
  if (!user.email_notifications_enabled || !emailConfigured()) return;

  const cursor = user.notifications_emailed_through ?? '1970-01-01T00:00:00.000Z';
  const unsent = notifications.filter((n) => n.occurredAt > cursor);
  if (unsent.length === 0) return;

  const html = `
    <p>Here's what's new on NEXT:</p>
    <ul>${unsent.map((n) => `<li>${n.message}</li>`).join('')}</ul>
    <p style="color:#888;font-size:12px;">You're getting this because email notifications are on in your NEXT settings.</p>
  `;
  const result = await sendEmail({ to: user.email, subject: `${unsent.length} new update${unsent.length === 1 ? '' : 's'} on NEXT`, html, kind: 'digest', userId: user.id });
  if (result.ok) await setNotificationsEmailedThrough(user.id, new Date().toISOString());
}
