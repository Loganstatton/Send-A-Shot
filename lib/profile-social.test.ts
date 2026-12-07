import { describe, expect, it } from 'vitest';

const { createArtist, createUser, db, getFeedEvents, getUserById } = await import('./db');
const { buildFeedAssemblyContext, buildFeedItems } = await import('./feed-items');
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
  it('every player can post (Traders, approved Artists and Scouts) — not pending applicants — with a length limit, a valid link and a daily cap', async () => {
    const artist = await makeUser('Poster', 'artist');
    const pending = await makeUser('Pending', 'scout', 'pending');
    const trader = await makeUser('Trader');
    expect((await s.createPost(trader, 'Called this one early', null)).ok).toBe(true);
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

  it('you can follow any player — Traders, approved Artists and Scouts — but not pending applicants or yourself', async () => {
    const artist = await makeUser('Followed', 'artist');
    const pending = await makeUser('NotYet', 'artist', 'pending');
    const trader = await makeUser('JustTrader');
    const fan = await makeUser('Follower');
    expect((await s.setFollow(fan, trader.id, true)).ok).toBe(true);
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

describe('Bios and blocking', () => {
  it('a bio is one line, up to 160 characters; empty clears it', async () => {
    const u = await makeUser('Bio');
    expect((await s.setBio(u.id, 'x'.repeat(s.BIO_MAX + 1))).ok).toBe(false);
    const r = await s.setBio(u.id, '  Found Juno\nbefore anyone  ');
    expect(r.ok && r.bio).toBe('Found Juno before anyone');
    expect((await getUserById(u.id))!.bio).toBe('Found Juno before anyone');
    expect((await s.setBio(u.id, '')).ok).toBe(true);
    expect((await getUserById(u.id))!.bio ?? null).toBeNull();
  });

  it('a block ends follows both ways and stops follows, likes and comments in both directions', async () => {
    const a = await makeUser('Blocker');
    const b = await makeUser('Blocked');
    await s.setFollow(a, b.id, true);
    await s.setFollow(b, a.id, true);
    const aPost = await s.createPost(a, 'mine', null);
    const bPost = await s.createPost(b, 'theirs', null);
    if (!aPost.ok || !bPost.ok) throw new Error('posts');
    await s.addComment(b, aPost.id, 'before the block');
    expect((await s.blockUser(a, b.id)).ok).toBe(true);
    expect((await s.blockUser(a, b.id)).ok).toBe(true);                 // twice is fine
    expect(await s.isFollowing(a.id, b.id)).toBe(false);
    expect(await s.isFollowing(b.id, a.id)).toBe(false);
    expect((await s.setFollow(b, a.id, true)).ok).toBe(false);
    expect((await s.setFollow(a, b.id, true)).ok).toBe(false);
    expect((await s.addComment(b, aPost.id, 'hi')).ok).toBe(false);
    expect((await s.addComment(a, bPost.id, 'hi')).ok).toBe(false);
    expect((await s.setLike(b, aPost.id, true)).ok).toBe(false);
    // b's old comment is hidden from a, but still there for others
    const other = await makeUser('Bystander');
    expect((await s.getProfilePosts(a.id, a.id))[0].comments.length).toBe(0);
    expect((await s.getProfilePosts(a.id, other.id))[0].comments.length).toBe(1);
    expect((await s.getBlockedUsers(a.id)).map((x) => x.id)).toEqual([b.id]);
    expect(await s.hasBlocked(a.id, b.id)).toBe(true);
    expect(await s.hasBlocked(b.id, a.id)).toBe(false);
    expect((await s.blockUser(a, a.id)).ok).toBe(false);
    await s.unblockUser(a, b.id);
    expect((await s.setFollow(b, a.id, true)).ok).toBe(true);
  });

  it('a profile can be reported once per person; staff clear the photo and bio, logged', async () => {
    const target = await makeUser('Reportee');
    await s.setBio(target.id, 'something rude');
    await db.prepare("UPDATE users SET avatar_url = '/api/images/999999' WHERE id = ?").run(target.id);
    const r1 = await makeUser('R1');
    const r2 = await makeUser('R2');
    expect((await s.reportProfile(r1, target.id, 'offensive bio')).ok).toBe(true);
    expect((await s.reportProfile(r1, target.id, 'again')).ok).toBe(true);
    expect((await s.reportProfile(r2, target.id, null)).ok).toBe(true);
    expect((await s.reportProfile(target, target.id, 'me')).ok).toBe(false);
    const listed = (await s.getReportedProfiles()).find((p) => p.id === target.id)!;
    expect(listed.report_count).toBe(2);
    const staff = await makeUser('Mod', 'trader', 'approved', 'admin');
    expect((await s.resolveProfileReports(r1, target.id, 'clear')).ok).toBe(false);
    expect((await s.resolveProfileReports(staff, target.id, 'clear')).ok).toBe(true);
    const after = (await getUserById(target.id))!;
    expect(after.bio ?? null).toBeNull();
    expect(after.avatar_url ?? null).toBeNull();
    expect((await s.getReportedProfiles()).some((p) => p.id === target.id)).toBe(false);
  });
});

describe('Profile posts on the Feed', () => {
  const feedPostsFor = async (viewerId: number) => {
    const events = await getFeedEvents(200, undefined, viewerId);
    const items = await buildFeedItems(events, await buildFeedAssemblyContext(viewerId, events));
    return items.filter((i) => i.eventType === 'profile_post');
  };

  it('an approved Artist’s post reaches everyone, with their NEXT stock on the card', async () => {
    const artistUser = await makeUser('FeedArtist', 'artist');
    const stock = await createArtist({ name: `Feed Stock ${seq}`, genre: 'Pop', music_talent: 6, growth_velocity: 6, engagement_quality: 6, original_song_response: 6,
      brand_personality: 6, content_consistency: 6, commercial_potential: 6, professionalism: 6 }, { id: artistUser.id, name: artistUser.name });
    await db.prepare('UPDATE artists SET claimed_by_user_id = ? WHERE id = ?').run(artistUser.id, stock.id);
    const stranger = await makeUser('Stranger');
    const r = await s.createPost(artistUser, 'New single out Friday', 'youtube.com/watch?v=xyz');
    if (!r.ok) throw new Error(r.error);
    const card = (await feedPostsFor(stranger.id)).find((i) => i.extra?.profilePost?.id === r.id);
    expect(card).toBeDefined();
    expect(card!.actor?.id).toBe(artistUser.id);
    expect(card!.artist?.id).toBe(stock.id);
    expect(card!.extra?.profilePost).toMatchObject({ body: 'New single out Friday', linkUrl: 'https://youtube.com/watch?v=xyz', byArtist: true, isOwn: false });
    // Logged out (no viewer) sees it too.
    expect((await getFeedEvents(200)).some((e) => e.event_type === 'profile_post' && Number(e.ref_id) === r.id)).toBe(true);
  });

  it('a player’s post reaches only their followers (and themselves), and is in Following', async () => {
    const author = await makeUser('FeedTrader');
    const follower = await makeUser('Follower');
    const stranger = await makeUser('Stranger2');
    expect((await s.setFollow(follower, author.id, true)).ok).toBe(true);
    const r = await s.createPost(author, 'Called it early', null);
    if (!r.ok) throw new Error(r.error);
    const seen = (await feedPostsFor(follower.id)).find((i) => i.extra?.profilePost?.id === r.id);
    expect(seen?.factors.isFollowed).toBe(true);
    expect((await feedPostsFor(author.id)).find((i) => i.extra?.profilePost?.id === r.id)?.extra?.profilePost?.isOwn).toBe(true);
    expect((await feedPostsFor(stranger.id)).some((i) => i.extra?.profilePost?.id === r.id)).toBe(false);
    expect((await getFeedEvents(200)).some((e) => e.event_type === 'profile_post' && Number(e.ref_id) === r.id)).toBe(false);
  });

  it('deleted, hidden and blocked posts leave the Feed', async () => {
    const artistUser = await makeUser('FeedArtist2', 'artist');
    const viewer = await makeUser('Viewer');
    const staff = await makeUser('Staff2', 'trader', 'approved', 'admin');
    const a = await s.createPost(artistUser, 'one', null);
    const b = await s.createPost(artistUser, 'two', null);
    const c = await s.createPost(artistUser, 'three', null);
    if (!a.ok || !b.ok || !c.ok) throw new Error('post failed');
    await s.deletePost(artistUser, a.id);   // the author deletes
    await s.deletePost(staff, b.id);        // staff hide
    let ids = (await feedPostsFor(viewer.id)).map((i) => i.extra?.profilePost?.id);
    expect(ids).not.toContain(a.id);
    expect(ids).not.toContain(b.id);
    expect(ids).toContain(c.id);
    await s.blockUser(viewer, artistUser.id);
    ids = (await feedPostsFor(viewer.id)).map((i) => i.extra?.profilePost?.id);
    expect(ids).not.toContain(c.id);
  });
});
