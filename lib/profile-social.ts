import { db } from './pg';
import { pushToPlayer } from './push';
import { logAdminAction } from './audit';
import type { User } from './types';
import { checkText } from './content-filter';
import { createFeedEvent } from './db';

// Every player's profile is social: a Trader, or an approved Artist or Scout (lib/account-types.ts), has a photo, a
// bio and posts; anyone signed in can follow them, like their posts and comment. Moderation is light but real:
// authors delete their own posts and comments, a profile's owner can remove comments on their own posts, staff can
// hide anything, anything three different people report is hidden automatically until staff look at it, and anyone
// can block anyone: a block ends follows both ways and keeps each one's posts, comments, likes and follows away
// from the other.

export const POST_MAX = 1000;
export const COMMENT_MAX = 500;
export const POSTS_PER_DAY = 10;
export const COMMENTS_PER_10_MIN = 20;
export const AUTO_HIDE_REPORTS = 3;
const PAGE = 20;

type Who = Pick<User, 'id' | 'role' | 'account_type' | 'account_status'>;
const isStaff = (u: Pick<User, 'role'>) => u.role === 'internal' || u.role === 'admin';
export const BIO_MAX = 160;
export const hasSocialProfile = (u: Pick<User, 'account_type' | 'account_status'>) =>
  u.account_type === 'trader' || ((u.account_type === 'artist' || u.account_type === 'scout') && u.account_status === 'approved');

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

export type ProfileComment = { id: number; post_id: number; user_id: number; user_name: string; user_avatar: string | null; body: string; created_at: string };
export type ProfilePost = {
  id: number; author_id: number; body: string; link_url: string | null; created_at: string;
  like_count: number; liked_by_viewer: boolean; comment_count: number; comments: ProfileComment[];
};

function cleanText(v: unknown, max: number): { ok: true; text: string } | { ok: false; error: string } {
  const text = typeof v === 'string' ? v.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  if (!text) return { ok: false, error: 'Write something first.' };
  if (text.length > max) return { ok: false, error: `Keep it under ${max.toLocaleString()} characters.` };
  const filtered = checkText(text, 'Your post');
  if (!filtered.ok) return filtered;
  return { ok: true, text };
}
function cleanLink(v: unknown): { ok: true; url: string | null } | { ok: false; error: string } {
  if (v == null || (typeof v === 'string' && !v.trim())) return { ok: true, url: null };
  if (typeof v !== 'string' || v.length > 300) return { ok: false, error: 'That link isn’t valid.' };
  try {
    const u = new URL(/^https?:\/\//i.test(v.trim()) ? v.trim() : `https://${v.trim()}`);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname.includes('.')) return { ok: false, error: 'That link isn’t valid.' };
    return { ok: true, url: u.toString() };
  } catch {
    return { ok: false, error: 'That link isn’t valid.' };
  }
}
const since = (ms: number) => new Date(Date.now() - ms).toISOString();
const now = () => new Date().toISOString();

// --- posts --------------------------------------------------------------------------------------------------------
export async function createPost(author: Who, body: unknown, link: unknown): Promise<Result<{ id: number }>> {
  if (!hasSocialProfile(author)) return { ok: false, error: 'Choose your account type (or wait for approval) to post on your profile.', status: 403 };
  const t = cleanText(body, POST_MAX);
  if (!t.ok) return t;
  const l = cleanLink(link);
  if (!l.ok) return l;
  const recent = Number(((await db.prepare('SELECT COUNT(*) AS c FROM profile_posts WHERE author_id = ? AND created_at >= ?').get(author.id, since(86_400_000))) as { c: number }).c);
  if (recent >= POSTS_PER_DAY) return { ok: false, error: `You can post up to ${POSTS_PER_DAY} times a day.`, status: 429 };
  const info = await db.prepare('INSERT INTO profile_posts (author_id, body, link_url, created_at) VALUES (?, ?, ?, ?)').run(author.id, t.text, l.url, now());
  const id = Number(info.lastInsertRowid);
  // On the Feed too (who sees it: lib/db.ts getFeedEvents). An Artist's post carries their NEXT stock, so the card
  // can offer View artist and Back.
  const listed = author.account_type === 'artist'
    ? (await db.prepare('SELECT id FROM artists WHERE claimed_by_user_id = ? AND next_listed AND next_retired_at IS NULL ORDER BY id LIMIT 1').get(author.id)) as { id: number } | undefined
    : undefined;
  await createFeedEvent({ eventType: 'profile_post', actorUserId: author.id, artistId: listed ? Number(listed.id) : undefined, refType: 'profile_post', refId: id, dedupeKey: `profile_post:${id}` });
  return { ok: true, id };
}

export type FeedProfilePost = { id: number; author_id: number; body: string; link_url: string | null; deleted_at: string | null; hidden_at: string | null };
/** Profile posts by id, for Feed cards (lib/feed-items.ts). */
export async function getProfilePostsByIds(ids: number[]): Promise<Map<number, FeedProfilePost>> {
  const out = new Map<number, FeedProfilePost>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  const rows = (await db.prepare(`SELECT id, author_id, body, link_url, deleted_at, hidden_at FROM profile_posts WHERE id IN (${unique.map(() => '?').join(',')})`).all(...unique)) as FeedProfilePost[];
  for (const r of rows) out.set(Number(r.id), { ...r, id: Number(r.id), author_id: Number(r.author_id) });
  return out;
}

/** Who this player follows (profile follows), for the Feed's Following tab. */
export async function getFollowedUserIds(userId: number): Promise<Set<number>> {
  const rows = (await db.prepare('SELECT followee_id FROM profile_follows WHERE follower_id = ?').all(userId)) as { followee_id: number }[];
  return new Set(rows.map((r) => Number(r.followee_id)));
}

export async function deletePost(actor: Who, postId: number): Promise<Result> {
  const post = (await db.prepare('SELECT author_id FROM profile_posts WHERE id = ? AND deleted_at IS NULL').get(postId)) as { author_id: number } | undefined;
  if (!post) return { ok: false, error: 'Post not found.', status: 404 };
  if (Number(post.author_id) === actor.id) {
    await db.prepare('UPDATE profile_posts SET deleted_at = ? WHERE id = ?').run(now(), postId);
    return { ok: true };
  }
  if (!isStaff(actor)) return { ok: false, error: 'You can only delete your own posts.', status: 403 };
  await db.prepare('UPDATE profile_posts SET hidden_at = ?, hidden_by = ? WHERE id = ?').run(now(), actor.id, postId);
  await logAdminAction(actor.id, 'profile_post_hidden', { type: 'profile_post', id: postId });
  return { ok: true };
}

// A profile's visible posts, newest first, each with its like count, whether the viewer liked it, and its
// comments (oldest first, so a thread reads top to bottom).
export async function getProfilePosts(authorId: number, viewerId: number | null, opts: { before?: number } = {}): Promise<ProfilePost[]> {
  const rows = (await db.prepare(`
    SELECT p.id, p.author_id, p.body, p.link_url, p.created_at,
      (SELECT COUNT(*) FROM profile_post_likes l WHERE l.post_id = p.id) AS like_count,
      EXISTS (SELECT 1 FROM profile_post_likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked_by_viewer,
      (SELECT COUNT(*) FROM profile_post_comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL AND c.hidden_at IS NULL) AS comment_count
    FROM profile_posts p
    WHERE p.author_id = ? AND p.deleted_at IS NULL AND p.hidden_at IS NULL ${opts.before ? 'AND p.id < ?' : ''}
      AND NOT EXISTS (SELECT 1 FROM users su WHERE su.id = p.author_id AND su.suspended_at IS NOT NULL)
    ORDER BY p.id DESC LIMIT ${PAGE}
  `).all(viewerId ?? 0, authorId, ...(opts.before ? [opts.before] : []))) as (Omit<ProfilePost, 'comments'> & { liked_by_viewer: boolean | number })[];
  if (rows.length === 0) return [];
  const ids = rows.map((r) => Number(r.id));
  const comments = (await db.prepare(`
    SELECT c.id, c.post_id, c.user_id, u.name AS user_name, u.avatar_url AS user_avatar, c.body, c.created_at
    FROM profile_post_comments c JOIN users u ON u.id = c.user_id
    WHERE c.post_id IN (${ids.map(() => '?').join(',')}) AND c.deleted_at IS NULL AND c.hidden_at IS NULL AND u.suspended_at IS NULL
      AND c.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)
      AND c.user_id NOT IN (SELECT blocker_id FROM user_blocks WHERE blocked_id = ?)
    ORDER BY c.id ASC
  `).all(...ids, viewerId ?? 0, viewerId ?? 0)) as ProfileComment[];
  return rows.map((r) => ({
    ...r, id: Number(r.id), author_id: Number(r.author_id), like_count: Number(r.like_count), comment_count: Number(r.comment_count),
    liked_by_viewer: r.liked_by_viewer === true || (r.liked_by_viewer as unknown) === 1,
    comments: comments.filter((c) => Number(c.post_id) === Number(r.id)).map((c) => ({ ...c, id: Number(c.id), post_id: Number(c.post_id), user_id: Number(c.user_id) })),
  }));
}

async function visiblePost(postId: number): Promise<{ author_id: number } | undefined> {
  const p = (await db.prepare('SELECT author_id FROM profile_posts WHERE id = ? AND deleted_at IS NULL AND hidden_at IS NULL').get(postId)) as { author_id: number } | undefined;
  return p && { author_id: Number(p.author_id) };
}

// --- likes --------------------------------------------------------------------------------------------------------
export async function setLike(user: Who, postId: number, liked: boolean): Promise<Result<{ likeCount: number }>> {
  const post = await visiblePost(postId);
  if (!post || (liked && (await isBlockedEitherWay(user.id, post.author_id)))) return { ok: false, error: 'Post not found.', status: 404 };
  if (liked) await db.prepare('INSERT INTO profile_post_likes (post_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(postId, user.id, now());
  else await db.prepare('DELETE FROM profile_post_likes WHERE post_id = ? AND user_id = ?').run(postId, user.id);
  const c = (await db.prepare('SELECT COUNT(*) AS c FROM profile_post_likes WHERE post_id = ?').get(postId)) as { c: number };
  return { ok: true, likeCount: Number(c.c) };
}

// --- comments -----------------------------------------------------------------------------------------------------
export async function addComment(user: Who, postId: number, body: unknown): Promise<Result<{ id: number }>> {
  if (!user.account_type && !isStaff(user)) return { ok: false, error: 'Choose your account type first.', status: 403 };
  const post = await visiblePost(postId);
  if (!post || (await isBlockedEitherWay(user.id, post.author_id))) return { ok: false, error: 'Post not found.', status: 404 };
  const t = cleanText(body, COMMENT_MAX);
  if (!t.ok) return t;
  const recent = Number(((await db.prepare('SELECT COUNT(*) AS c FROM profile_post_comments WHERE user_id = ? AND created_at >= ?').get(user.id, since(10 * 60_000))) as { c: number }).c);
  if (recent >= COMMENTS_PER_10_MIN) return { ok: false, error: 'You’re commenting very fast — wait a few minutes.', status: 429 };
  const info = await db.prepare('INSERT INTO profile_post_comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(postId, user.id, t.text, now());
  if (post.author_id !== user.id) {
    const who = ((await db.prepare('SELECT name FROM users WHERE id = ?').get(user.id)) as { name: string } | undefined)?.name ?? 'Someone';
    pushToPlayer(post.author_id, 'social', { title: `${who} commented on your post`, body: t.text, url: `/next/profile/${post.author_id}` });
  }
  return { ok: true, id: info.lastInsertRowid as number };
}

// The commenter can delete their comment; the profile owner can remove comments on their own posts; staff hide.
export async function deleteComment(actor: Who, commentId: number): Promise<Result> {
  const c = (await db.prepare(`
    SELECT c.user_id, p.author_id FROM profile_post_comments c JOIN profile_posts p ON p.id = c.post_id
    WHERE c.id = ? AND c.deleted_at IS NULL AND c.hidden_at IS NULL
  `).get(commentId)) as { user_id: number; author_id: number } | undefined;
  if (!c) return { ok: false, error: 'Comment not found.', status: 404 };
  if (Number(c.user_id) === actor.id || Number(c.author_id) === actor.id) {
    await db.prepare('UPDATE profile_post_comments SET deleted_at = ? WHERE id = ?').run(now(), commentId);
    return { ok: true };
  }
  if (!isStaff(actor)) return { ok: false, error: 'You can’t remove this comment.', status: 403 };
  await db.prepare('UPDATE profile_post_comments SET hidden_at = ?, hidden_by = ? WHERE id = ?').run(now(), actor.id, commentId);
  await logAdminAction(actor.id, 'profile_comment_hidden', { type: 'profile_comment', id: commentId });
  return { ok: true };
}

// --- follows ------------------------------------------------------------------------------------------------------
export async function setFollow(user: Who, followeeId: number, follow: boolean): Promise<Result<{ followers: number }>> {
  if (followeeId === user.id) return { ok: false, error: 'You can’t follow yourself.' };
  const target = (await db.prepare('SELECT account_type, account_status FROM users WHERE id = ?').get(followeeId)) as Pick<User, 'account_type' | 'account_status'> | undefined;
  if (!target || !hasSocialProfile(target)) return { ok: false, error: 'That profile can’t be followed yet.', status: 404 };
  if (follow && (await isBlockedEitherWay(user.id, followeeId))) return { ok: false, error: 'You can’t follow this profile.', status: 403 };
  if (follow) {
    const added = await db.prepare('INSERT INTO profile_follows (follower_id, followee_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING follower_id').run(user.id, followeeId, now());
    if (added.changes > 0) {
      const who = ((await db.prepare('SELECT name FROM users WHERE id = ?').get(user.id)) as { name: string } | undefined)?.name ?? 'Someone';
      pushToPlayer(followeeId, 'social', { title: 'New follower', body: `${who} followed you on NEXT.`, url: `/next/profile/${user.id}` });
    }
  }
  else await db.prepare('DELETE FROM profile_follows WHERE follower_id = ? AND followee_id = ?').run(user.id, followeeId);
  return { ok: true, followers: (await getFollowCounts(followeeId)).followers };
}
// How many posts a profile shows (not deleted or hidden; nothing from a suspended author).
export async function countProfilePosts(authorId: number): Promise<number> {
  const row = (await db.prepare(`SELECT COUNT(*) AS c FROM profile_posts p WHERE p.author_id = ? AND p.deleted_at IS NULL AND p.hidden_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM users su WHERE su.id = p.author_id AND su.suspended_at IS NOT NULL)`).get(authorId)) as { c: number };
  return Number(row.c);
}
export async function getFollowCounts(userId: number): Promise<{ followers: number; following: number }> {
  const r = (await db.prepare(`SELECT
    (SELECT COUNT(*) FROM profile_follows WHERE followee_id = ?) AS followers,
    (SELECT COUNT(*) FROM profile_follows WHERE follower_id = ?) AS following`).get(userId, userId)) as { followers: number; following: number };
  return { followers: Number(r.followers), following: Number(r.following) };
}
export async function isFollowing(followerId: number, followeeId: number): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM profile_follows WHERE follower_id = ? AND followee_id = ?').get(followerId, followeeId));
}

// --- reports ------------------------------------------------------------------------------------------------------
export async function report(user: Who, kind: 'post' | 'comment', targetId: number, reason: unknown): Promise<Result<{ hidden: boolean }>> {
  const table = kind === 'post' ? 'profile_posts' : 'profile_post_comments';
  const ownerCol = kind === 'post' ? 'author_id' : 'user_id';
  const row = (await db.prepare(`SELECT ${ownerCol} AS owner FROM ${table} WHERE id = ? AND deleted_at IS NULL AND hidden_at IS NULL`).get(targetId)) as { owner: number } | undefined;
  if (!row) return { ok: false, error: 'Not found.', status: 404 };
  if (Number(row.owner) === user.id) return { ok: false, error: 'You can delete your own instead.' };
  const why = typeof reason === 'string' ? reason.trim().slice(0, 300) || null : null;
  await db.prepare('INSERT INTO profile_reports (target_kind, target_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(kind, targetId, user.id, why, now());
  const n = Number(((await db.prepare('SELECT COUNT(*) AS c FROM profile_reports WHERE target_kind = ? AND target_id = ?').get(kind, targetId)) as { c: number }).c);
  if (n >= AUTO_HIDE_REPORTS) {
    await db.prepare(`UPDATE ${table} SET hidden_at = ? WHERE id = ? AND hidden_at IS NULL`).run(now(), targetId);
    return { ok: true, hidden: true };
  }
  return { ok: true, hidden: false };
}

export type ReportedItem = {
  kind: 'post' | 'comment'; id: number; body: string; author_id: number; author_name: string; author_email: string;
  profile_id: number; report_count: number; reasons: string[]; last_reported_at: string; hidden: boolean;
};
export async function getReportedProfileItems(): Promise<ReportedItem[]> {
  const rows = (await db.prepare(`
    SELECT r.target_kind AS kind, r.target_id AS id, COUNT(*) AS report_count, MAX(r.created_at) AS last_reported_at,
      STRING_AGG(r.reason, ' | ') FILTER (WHERE r.reason IS NOT NULL) AS reasons,
      COALESCE(p.body, c.body) AS body,
      COALESCE(p.author_id, c.user_id) AS author_id,
      COALESCE(p.author_id, cp.author_id) AS profile_id,
      COALESCE(p.hidden_at, c.hidden_at) IS NOT NULL AS hidden
    FROM profile_reports r
    LEFT JOIN profile_posts p ON r.target_kind = 'post' AND p.id = r.target_id AND p.deleted_at IS NULL
    LEFT JOIN profile_post_comments c ON r.target_kind = 'comment' AND c.id = r.target_id AND c.deleted_at IS NULL
    LEFT JOIN profile_posts cp ON cp.id = c.post_id
    GROUP BY r.target_kind, r.target_id, p.body, c.body, p.author_id, c.user_id, cp.author_id, p.hidden_at, c.hidden_at
    HAVING COALESCE(p.body, c.body) IS NOT NULL
    ORDER BY MAX(r.created_at) DESC LIMIT 200
  `).all()) as (Omit<ReportedItem, 'reasons' | 'author_name' | 'author_email'> & { reasons: string | null })[];
  if (rows.length === 0) return [];
  const users = new Map(((await db.prepare(`SELECT id, name, email FROM users WHERE id IN (${rows.map(() => '?').join(',')})`)
    .all(...rows.map((r) => r.author_id))) as { id: number; name: string; email: string }[]).map((u) => [Number(u.id), u]));
  return rows.map((r) => ({
    ...r, id: Number(r.id), author_id: Number(r.author_id), profile_id: Number(r.profile_id), report_count: Number(r.report_count),
    hidden: r.hidden === true || (r.hidden as unknown) === 1, reasons: r.reasons ? r.reasons.split(' | ') : [],
    author_name: users.get(Number(r.author_id))?.name ?? '(deleted)', author_email: users.get(Number(r.author_id))?.email ?? '',
  }));
}

// Staff: hide or bring back a reported post or comment.
export async function setHidden(actor: Who, kind: 'post' | 'comment', id: number, hidden: boolean): Promise<Result> {
  if (!isStaff(actor)) return { ok: false, error: 'forbidden', status: 403 };
  const table = kind === 'post' ? 'profile_posts' : 'profile_post_comments';
  const r = await db.prepare(`UPDATE ${table} SET hidden_at = ?, hidden_by = ? WHERE id = ? AND deleted_at IS NULL`).run(hidden ? now() : null, hidden ? actor.id : null, id);
  if (r.changes === 0) return { ok: false, error: 'Not found.', status: 404 };
  if (!hidden) await db.prepare('DELETE FROM profile_reports WHERE target_kind = ? AND target_id = ?').run(kind, id);
  await logAdminAction(actor.id, `profile_${kind}_${hidden ? 'hidden' : 'restored'}`, { type: `profile_${kind}`, id });
  return { ok: true };
}

// --- for notifications (lib/notifications.ts) ----------------------------------------------------------------------
export async function getSocialActivityFor(userId: number, sinceIso: string) {
  const [comments, followers, posts] = await Promise.all([
    db.prepare(`
      SELECT c.id, c.post_id, c.created_at, u.name AS user_name FROM profile_post_comments c
      JOIN profile_posts p ON p.id = c.post_id JOIN users u ON u.id = c.user_id
      WHERE p.author_id = ? AND c.user_id <> ? AND c.created_at >= ? AND c.deleted_at IS NULL AND c.hidden_at IS NULL AND u.suspended_at IS NULL
        AND c.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)
      ORDER BY c.id DESC LIMIT 30`).all(userId, userId, sinceIso, userId),
    db.prepare(`
      SELECT f.follower_id, f.created_at, u.name AS user_name FROM profile_follows f JOIN users u ON u.id = f.follower_id
      WHERE f.followee_id = ? AND f.created_at >= ? AND u.suspended_at IS NULL
        AND f.follower_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)
      ORDER BY f.created_at DESC LIMIT 30`).all(userId, sinceIso, userId),
    db.prepare(`
      SELECT p.id, p.author_id, p.created_at, u.name AS author_name, u.account_type FROM profile_posts p
      JOIN profile_follows f ON f.followee_id = p.author_id AND f.follower_id = ? JOIN users u ON u.id = p.author_id
      WHERE p.created_at >= ? AND p.deleted_at IS NULL AND p.hidden_at IS NULL AND u.suspended_at IS NULL ORDER BY p.id DESC LIMIT 30`).all(userId, sinceIso),
  ]);
  return {
    comments: comments as { id: number; post_id: number; created_at: string; user_name: string }[],
    followers: followers as { follower_id: number; created_at: string; user_name: string }[],
    posts: posts as { id: number; author_id: number; created_at: string; author_name: string; account_type: string }[],
  };
}

// --- bio ----------------------------------------------------------------------------------------------------------
export async function setBio(userId: number, raw: unknown): Promise<Result<{ bio: string | null }>> {
  const bio = typeof raw === 'string' ? raw.replace(/\s*\n\s*/g, ' ').trim() : '';
  if (bio.length > BIO_MAX) return { ok: false, error: `Keep your bio under ${BIO_MAX} characters.` };
  const filtered = checkText(bio, 'Your bio');
  if (!filtered.ok) return filtered;
  await db.prepare('UPDATE users SET bio = ? WHERE id = ?').run(bio || null, userId);
  return { ok: true, bio: bio || null };
}

// --- blocking -----------------------------------------------------------------------------------------------------
// A block works both ways: it ends any follow between the two, and neither can follow, like or comment on the
// other's posts; each one's posts and comments are hidden from the other (here, in the Feed and in notifications).
// The person blocked isn't told. Staff can't be blocked out of moderation (their tools don't go through this).
export async function blockUser(blocker: Pick<User, 'id'>, blockedId: number): Promise<Result> {
  if (blockedId === blocker.id) return { ok: false, error: 'You can’t block yourself.' };
  const target = await db.prepare('SELECT id FROM users WHERE id = ?').get(blockedId);
  if (!target) return { ok: false, error: 'Profile not found.', status: 404 };
  await db.transaction(async () => {
    await db.prepare('INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING blocker_id').run(blocker.id, blockedId, now());
    await db.prepare('DELETE FROM profile_follows WHERE (follower_id = ? AND followee_id = ?) OR (follower_id = ? AND followee_id = ?)').run(blocker.id, blockedId, blockedId, blocker.id);
  });
  return { ok: true };
}
export async function unblockUser(blocker: Pick<User, 'id'>, blockedId: number): Promise<Result> {
  await db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').run(blocker.id, blockedId);
  return { ok: true };
}
export async function hasBlocked(blockerId: number, blockedId: number): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').get(blockerId, blockedId));
}
export async function isBlockedEitherWay(a: number, b: number): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)').get(a, b, b, a));
}
export async function getBlockedUsers(blockerId: number): Promise<{ id: number; name: string; avatar_url: string | null; created_at: string }[]> {
  return ((await db.prepare(`
    SELECT u.id, u.name, u.avatar_url, b.created_at FROM user_blocks b JOIN users u ON u.id = b.blocked_id
    WHERE b.blocker_id = ? ORDER BY b.created_at DESC
  `).all(blockerId)) as { id: number; name: string; avatar_url: string | null; created_at: string }[]).map((r) => ({ ...r, id: Number(r.id) }));
}

// --- reporting a profile (its photo, name or bio) ------------------------------------------------------------------
export async function reportProfile(user: Pick<User, 'id'>, profileId: number, reason: unknown): Promise<Result> {
  if (profileId === user.id) return { ok: false, error: 'You can edit your own profile instead.' };
  if (!(await db.prepare('SELECT 1 FROM users WHERE id = ?').get(profileId))) return { ok: false, error: 'Profile not found.', status: 404 };
  const why = typeof reason === 'string' ? reason.trim().slice(0, 300) || null : null;
  await db.prepare("INSERT INTO profile_reports (target_kind, target_id, reporter_id, reason, created_at) VALUES ('profile', ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(profileId, user.id, why, now());
  return { ok: true };
}
export type ReportedProfile = { id: number; name: string; email: string; bio: string | null; avatar_url: string | null; report_count: number; reasons: string[]; last_reported_at: string };
export async function getReportedProfiles(): Promise<ReportedProfile[]> {
  const rows = (await db.prepare(`
    SELECT u.id, u.name, u.email, u.bio, u.avatar_url, COUNT(*) AS report_count, MAX(r.created_at) AS last_reported_at,
      STRING_AGG(r.reason, ' | ') FILTER (WHERE r.reason IS NOT NULL) AS reasons
    FROM profile_reports r JOIN users u ON u.id = r.target_id
    WHERE r.target_kind = 'profile'
    GROUP BY u.id, u.name, u.email, u.bio, u.avatar_url
    ORDER BY MAX(r.created_at) DESC LIMIT 200
  `).all()) as (Omit<ReportedProfile, 'reasons'> & { reasons: string | null })[];
  return rows.map((r) => ({ ...r, id: Number(r.id), report_count: Number(r.report_count), reasons: r.reasons ? r.reasons.split(' | ') : [] }));
}
// Staff: clear a reported profile's photo and bio (the name is changed through Admin → Users), or dismiss the reports.
export async function resolveProfileReports(actor: Who, profileId: number, action: 'clear' | 'dismiss'): Promise<Result> {
  if (!isStaff(actor)) return { ok: false, error: 'forbidden', status: 403 };
  if (action === 'clear') {
    const u = (await db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(profileId)) as { avatar_url: string | null } | undefined;
    if (!u) return { ok: false, error: 'Not found.', status: 404 };
    await db.prepare('UPDATE users SET avatar_url = NULL, bio = NULL WHERE id = ?').run(profileId);
    const imgId = u.avatar_url?.startsWith('/api/images/') ? Number(u.avatar_url.slice('/api/images/'.length)) : NaN;
    if (Number.isSafeInteger(imgId)) await db.prepare('DELETE FROM uploaded_images WHERE id = ?').run(imgId);
  }
  await db.prepare("DELETE FROM profile_reports WHERE target_kind = 'profile' AND target_id = ?").run(profileId);
  await logAdminAction(actor.id, action === 'clear' ? 'profile_cleared' : 'profile_reports_dismissed', { type: 'user', id: profileId });
  return { ok: true };
}
