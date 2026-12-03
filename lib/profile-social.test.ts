import { describe, expect, it } from 'vitest';

const { createUser, db, getUserById } = await import('./db');
const s = await import('./profile-social');
const { getNotificationsForUser } = await import('./notifications');

let seq = 0;
async function makeUser(label: string, type: 'trader' | 'artist' | 'scout' = 'trader', status = 'approved', role = 'public') {
  seq++;
  const u = await createUser({ name: `${label} ${seq}`, email: `social-${label.toLowerCase()}-${seq}@example.com`, password_hash: 'h' });
  await db.prepare('UPDATE users SET account_type = ?, account_status = ?, role = ? WHERE id = ?').run(type, status, role, u.id);
  return (await getUserById(u.id))!;
}

describe('Profile posts', () => {
  it('only approved Artists and Scouts can post, with a length limit, a valid link and a daily cap', async () => {
    const artist = await makeUser('Poster', 'artist');
    const pending = await makeUser('Pending', 'scout', 'pending');
    const trader = await makeUser('Trader');
    expect((await s.createPost(trader, 'hi', null)).ok).toBe(false);
    expect((await s.createPost(pending, 'hi', null)).ok).toBe(false);
    expect((await s.createPost(artist, '   ', null)).ok).toBe(false);
    expect((await s.createPost(artist, 'x'.repeat(s.POST_MAX + 1), null)).ok).toBe(false);
    expect((await s.createPost(artist, 'New single', 'javascript:alert(1)')).ok).toBe(false);
    const ok = await s.createPost(artist, 'New single out Friday', 'youtube.com/watch?v=abc');
    expect(ok.ok).toBe(true);
    const posts = await s.getProfilePosts(artist.id, null);
    expect(posts[0].link_url).toBe('https://youtube.com/watch?v=abc');
    for (let i = 1; i < s.POSTS_PER_DAY; i++) expect((await s.createPost(artist, `post ${i}`, null)).ok).toBe(true);
    const capped = await s.createPost(artist, 'one too many', null);
    expect(capped.ok).toBe(false);
  });

  it('the author deletes their own post; someone else cannot; staff hide it (logged)', async () => {
    const scout = await makeUser('Scouty', 'scout');
    const other = await makeUser('Other');
    const staff = await makeUser('Staff', 'trader', 'approved', 'admin');
    const a = await s.createPost(scout, 'first', null);
    const b = await s.createPost(scout, 'second', null);
    if (!a.ok || !b.ok) throw new Error('post failed');
    expect((await s.deletePost(other, a.id)).ok).toBe(false);
    expect((await s.deletePost(scout, a.id)).ok).toBe(true);
    expect((await s.deletePost(staff, b.id)).ok).toBe(true);
    expect(await s.getProfilePosts(scout.id, null)).toHaveLength(0);
    const log = (await db.prepare("SELECT COUNT(*) AS c FROM admin_audit_log WHERE action = 'profile_post_hidden' AND target_id = ?").get(String(b.id))) as { c: number };
    expect(Number(log.c)).toBe(1);
  });
});

describe('Likes, comments and follows', () => {
  it('a like counts once per person and can be undone', async () => {
    const artist = await makeUser('Liked', 'artist');
    const fan = await makeUser('Fan');
    const p = await s.createPost(artist, 'like me', null);
    if (!p.ok) throw new Error('post failed');
    await s.setLike(fan, p.id, true);
    const again = await s.setLike(fan, p.id, true);
    expect(again.ok && again.likeCount).toBe(1);
    expect((await s.getProfilePosts(artist.id, fan.id))[0].liked_by_viewer).toBe(true);
    const off = await s.setLike(fan, p.id, false);
    expect(off.ok && off.likeCount).toBe(0);
  });

  it('anyone with an account type comments; the commenter or the profile owner can delete it; nobody else', async () => {
    const artist = await makeUser('Commented', 'artist');
    const fan = await makeUser('Commenter');
    const stranger = await makeUser('Stranger');
    const p = await s.createPost(artist, 'thoughts?', null);
    if (!p.ok) throw new Error('post failed');
    const c1 = await s.addComment(fan, p.id, 'Love it');
    const c2 = await s.addComment(fan, p.id, 'Second');
    if (!c1.ok || !c2.ok) throw new Error('comment failed');
    expect((await s.addComment(fan, p.id, 'x'.repeat(s.COMMENT_MAX + 1))).ok).toBe(false);
    expect((await s.deleteComment(stranger, c1.id)).ok).toBe(false);
    expect((await s.deleteComment(fan, c1.id)).ok).toBe(true);
    expect((await s.deleteComment(artist, c2.id)).ok).toBe(true);
    expect((await s.getProfilePosts(artist.id, null))[0].comments).toHaveLength(0);
  });

  it('commenting is rate-limited', async () => {
    const artist = await makeUser('Busy', 'artist');
    const fan = await makeUser('Fast');
    const p = await s.createPost(artist, 'busy post', null);
    if (!p.ok) throw new Error('post failed');
    for (let i = 0; i < s.COMMENTS_PER_10_MIN; i++) expect((await s.addComment(fan, p.id, `c${i}`)).ok).toBe(true);
    expect((await s.addComment(fan, p.id, 'one more')).ok).toBe(false);
  });

  it('you can follow approved Artists and Scouts — not Traders, not pending applicants, not yourself', async () => {
    const artist = await makeUser('Followed', 'artist');
    const pending = await makeUser('NotYet', 'artist', 'pending');
    const trader = await makeUser('JustTrader');
    const fan = await makeUser('Follower');
    expect((await s.setFollow(fan, trader.id, true)).ok).toBe(false);
    expect((await s.setFollow(fan, pending.id, true)).ok).toBe(false);
    expect((await s.setFollow(artist, artist.id, true)).ok).toBe(false);
    const f = await s.setFollow(fan, artist.id, true);
    expect(f.ok && f.followers).toBe(1);
    await s.setFollow(fan, artist.id, true);
    expect((await s.getFollowCounts(artist.id)).followers).toBe(1);
    expect(await s.isFollowing(fan.id, artist.id)).toBe(true);
    await s.setFollow(fan, artist.id, false);
    expect((await s.getFollowCounts(artist.id)).followers).toBe(0);
  });
});

describe('Reports and notifications', () => {
  it('three different reporters hide a post; staff can restore it, which clears the reports', async () => {
    const artist = await makeUser('Reported', 'artist');
    const staff = await makeUser('Mod', 'trader', 'approved', 'admin');
    const p = await s.createPost(artist, 'spam?', null);
    if (!p.ok) throw new Error('post failed');
    expect((await s.report(artist, 'post', p.id, 'mine')).ok).toBe(false);   // not your own
    const reporters = await Promise.all([makeUser('R1'), makeUser('R2'), makeUser('R3')]);
    await s.report(reporters[0], 'post', p.id, 'spam');
    await s.report(reporters[0], 'post', p.id, 'spam again');   // counted once
    await s.report(reporters[1], 'post', p.id, null);
    expect(await s.getProfilePosts(artist.id, null)).toHaveLength(1);
    const third = await s.report(reporters[2], 'post', p.id, 'rude');
    expect(third.ok && third.hidden).toBe(true);
    expect(await s.getProfilePosts(artist.id, null)).toHaveLength(0);
    const listed = (await s.getReportedProfileItems()).find((i) => i.kind === 'post' && i.id === p.id)!;
    expect(listed.report_count).toBe(3);
    expect(listed.hidden).toBe(true);
    expect((await s.setHidden(reporters[0], 'post', p.id, false)).ok).toBe(false);   // not staff
    expect((await s.setHidden(staff, 'post', p.id, false)).ok).toBe(true);
    expect(await s.getProfilePosts(artist.id, null)).toHaveLength(1);
    expect((await s.getReportedProfileItems()).some((i) => i.kind === 'post' && i.id === p.id)).toBe(false);
  });

  it('notifies an Artist of comments and new followers, and followers of new posts', async () => {
    const artist = await makeUser('Notified', 'artist');
    const fan = await makeUser('Notifier');
    await s.setFollow(fan, artist.id, true);
    const p = await s.createPost(artist, 'tour dates', null);
    if (!p.ok) throw new Error('post failed');
    await s.addComment(fan, p.id, 'see you there');
    await s.addComment(artist, p.id, 'thank you!');   // own comment: no notification
    const forArtist = await getNotificationsForUser((await getUserById(artist.id))!);
    expect(forArtist.filter((n) => n.kind === 'profile_comment')).toHaveLength(1);
    expect(forArtist.some((n) => n.kind === 'profile_follower' && n.message.startsWith(fan.name))).toBe(true);
    const forFan = await getNotificationsForUser((await getUserById(fan.id))!);
    expect(forFan.some((n) => n.kind === 'profile_post' && n.href === `/next/profile/${artist.id}`)).toBe(true);
  });
});
