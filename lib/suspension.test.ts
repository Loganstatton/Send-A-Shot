import { describe, expect, it } from 'vitest';

const { createUser, db, getUserById, getScoutProfile, getScoutLeaderboard, getFeedEvents } = await import('./db');
const s = await import('./profile-social');
const { setSuspended } = await import('./suspension');
const support = await import('./support');

let seq = 0;
async function makeUser(label: string, role = 'public') {
  seq++;
  const u = await createUser({ name: `${label} ${seq}`, email: `susp-${label.toLowerCase()}-${seq}@example.com`, password_hash: 'h' });
  await db.prepare("UPDATE users SET account_type = 'trader', account_status = 'approved', role = ? WHERE id = ?").run(role, u.id);
  return (await getUserById(u.id))!;
}

describe('Suspending an account (App Review 1.2: remove the person, not just the post)', () => {
  it('only admins, never yourself or a staff account, and a reason is required', async () => {
    const admin = await makeUser('Admin', 'admin');
    const scout = await makeUser('Scout', 'internal');
    const player = await makeUser('Player');
    expect((await setSuspended(scout, player.id, true, 'spam')).ok).toBe(false);
    expect((await setSuspended(admin, admin.id, true, 'x')).ok).toBe(false);
    expect((await setSuspended(admin, scout.id, true, 'x')).ok).toBe(false);
    expect((await setSuspended(admin, player.id, true, '  ')).ok).toBe(false);
    expect((await setSuspended(admin, 999999, true, 'x')).ok).toBe(false);
  });

  it('signs them out, hides their profile, posts, comments, feed activity and leaderboard place — and Unsuspend brings it all back', async () => {
    const admin = await makeUser('Admin', 'admin');
    const bad = await makeUser('Troll');
    const other = await makeUser('Other');
    const post = await s.createPost(bad, 'my post', null);
    const otherPost = await s.createPost(other, 'their post', null);
    if (!post.ok || !otherPost.ok) throw new Error('posts');
    await s.addComment(bad, otherPost.id, 'a comment from the troll');
    await db.prepare("INSERT INTO feed_events (event_type, actor_user_id, created_at) VALUES ('user_post', ?, ?)").run(bad.id, new Date().toISOString());
    const sessionBefore = bad.session_version ?? 0;
    expect((await getScoutLeaderboard()).some((e) => e.user.id === bad.id)).toBe(true);

    expect((await setSuspended(admin, bad.id, true, 'slurs in comments')).ok).toBe(true);
    const after = (await getUserById(bad.id))!;
    expect(after.suspended_at).toBeTruthy();
    expect(after.session_version).toBe(sessionBefore + 1);                       // every device signed out
    expect(await getScoutProfile(bad.id)).toBeUndefined();                        // profile page 404s
    expect(await s.getProfilePosts(bad.id, other.id)).toEqual([]);
    const theirs = await s.getProfilePosts(other.id, other.id);
    expect(theirs[0].comments.some((c) => c.user_id === bad.id)).toBe(false);
    expect((await getFeedEvents(50)).some((e) => Number(e.actor_user_id) === bad.id)).toBe(false);
    expect((await getScoutLeaderboard()).some((e) => e.user.id === bad.id)).toBe(false);
    const log = (await db.prepare("SELECT detail FROM admin_audit_log WHERE action = 'user_suspended' AND target_id = ?").get(String(bad.id))) as { detail: string } | undefined;
    expect(log?.detail).toBe('slurs in comments');

    expect((await setSuspended(admin, bad.id, false)).ok).toBe(true);
    expect((await getUserById(bad.id))!.suspended_at ?? null).toBeNull();
    expect(await getScoutProfile(bad.id)).toBeDefined();
    expect((await s.getProfilePosts(bad.id, other.id)).length).toBe(1);
  });
});

describe('Support page messages', () => {
  it('needs a name, a reply email, a topic and a real message; works signed out; bots are dropped quietly', async () => {
    const base = { name: 'Sam', email: 'sam@example.com', topic: 'account', message: 'I can’t sign in to my account.', userId: null, ip: '203.0.113.9' };
    expect((await support.submitSupportRequest({ ...base, name: '' })).ok).toBe(false);
    expect((await support.submitSupportRequest({ ...base, email: 'nope' })).ok).toBe(false);
    expect((await support.submitSupportRequest({ ...base, topic: 'free-money' })).ok).toBe(false);
    expect((await support.submitSupportRequest({ ...base, message: 'help' })).ok).toBe(false);
    const before = await support.getOpenSupportCount();
    expect((await support.submitSupportRequest({ ...base, website: 'http://spam.example' })).ok).toBe(true);
    expect(await support.getOpenSupportCount()).toBe(before);                    // the honeypot one isn't stored
    const r = await support.submitSupportRequest(base);
    expect(r.ok).toBe(true);
    expect(await support.getOpenSupportCount()).toBe(before + 1);
    const admin = await makeUser('Admin', 'admin');
    if (!r.ok) throw new Error('send');
    expect(await support.setSupportHandled(admin.id, r.id, true)).toBe(true);
    expect(await support.getOpenSupportCount()).toBe(before);
  });

  it('limits one address to 5 messages an hour', async () => {
    const base = { name: 'Flood', email: 'f@example.com', topic: 'other', message: 'Hello hello hello', userId: null, ip: '198.51.100.7' };
    for (let i = 0; i < 5; i++) expect((await support.submitSupportRequest(base)).ok).toBe(true);
    const sixth = await support.submitSupportRequest(base);
    expect(sixth.ok ? 0 : sixth.status).toBe(429);
  });
});
