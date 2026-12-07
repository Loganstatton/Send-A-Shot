// Artist and Scout profiles end to end (lib/profile-social.ts): an approved Artist posts from their profile; a
// Trader follows, likes and comments; the Artist sees the notifications and removes a comment; reports hide a post
// after three people flag it and an admin restores it.
// Run: node e2e/run-all.js profiles
const { spawn, execFileSync } = require('child_process');
const { chromium, request } = require('playwright');
const { ROOT, DEV_DB } = require('./env');

const PORT = 3128;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `e2e_profiles_${Date.now()}`;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch {} await new Promise((r) => setTimeout(r, 250)); } return false; };
const sql = (q) => execFileSync('psql', [DEV_DB, '-qAt', '-c', `SET search_path=${SCHEMA}; ${q}`], { encoding: 'utf8' }).trim();

(async () => {
  const server = spawn('npx', ['next', 'start', '-p', String(PORT)], {
    cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: DEV_DB, DATABASE_SCHEMA: SCHEMA, ADMIN_EMAILS: 'founder@example.com', APP_URL: BASE, NODE_ENV: 'production' },
  });
  let log = ''; server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d));
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
    const founder = await request.newContext({ baseURL: BASE });
    await founder.post('/api/auth/signup', { data: { name: 'Founder', email: 'founder@example.com', password: 'profiles-pass-9', tosAccepted: true, privacyAccepted: true } });
    await founder.post('/api/next/onboarding/complete');

    browser = await chromium.launch();
    const errors = [];
    const player = async (name, email) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(String(e)));
      const r = await ctx.request.post(`${BASE}/api/auth/signup`, { data: { name, email, password: 'profiles-pass-9', tosAccepted: true, privacyAccepted: true } });
      return { ctx, page, api: ctx.request, id: (await r.json()).id };
    };

    // An approved Artist
    const ari = await player('Nova Reyes', 'nova@example.com');
    await ari.api.post(`${BASE}/api/next/account-type`, { data: { type: 'artist', application: { stageName: 'Nova Reyes', genre: 'Pop', links: ['instagram.com/novareyes'], bio: 'Bedroom pop from Leeds.', noAi: true, termsAccepted: true } } });
    const appId = sql(`SELECT id FROM account_applications WHERE user_id = ${ari.id}`);
    let r = await founder.patch(`/api/admin/applications/${appId}`, { data: { decision: 'approved', codeSeen: true } });   // an Artist account without a NEXT stock: keeps its own profile page
    check('the Artist is approved', r.ok());

    // posting from the profile
    await ari.page.goto(`${BASE}/next/profile/${ari.id}`, { waitUntil: 'networkidle' });
    const composer = ari.page.getByTestId('post-composer');
    check('the Artist sees a composer on their own profile', await composer.isVisible());
    await composer.getByLabel('New post').fill('New single “Night Bus” is out Friday 🌧️');
    await composer.getByLabel('Link (optional)').fill('youtube.com/watch?v=nightbus');
    await composer.getByRole('button', { name: 'Post' }).click();
    await ari.page.getByText('New single “Night Bus” is out Friday').waitFor({ timeout: 15000 });
    const postId = Number(sql(`SELECT id FROM profile_posts WHERE author_id = ${ari.id}`));
    check('…and the post appears on the profile with its link', (await ari.page.getByTestId(`profile-post-${postId}`).innerText()).includes('youtube.com'));

    // a signed-out visitor sees it, but must log in to interact
    const anon = await (await browser.newContext()).newPage();
    await anon.goto(`${BASE}/next/profile/${ari.id}`, { waitUntil: 'networkidle' });
    check('anyone can read an Artist\'s posts', (await anon.locator('#main-content').innerText()).includes('Night Bus'));
    check('…and is asked to log in to like or comment', (await anon.getByText('to like and comment').count()) === 1 && (await anon.getByRole('textbox', { name: 'Add a comment' }).count()) === 0);

    // A Trader follows, likes and comments
    const fan = await player('Tess Trader', 'tess@example.com');
    await fan.api.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
    await fan.api.post(`${BASE}/api/next/onboarding/complete`);
    await fan.page.goto(`${BASE}/next/profile/${ari.id}`, { waitUntil: 'networkidle' });
    check('a visitor sees no composer on someone else\'s profile', (await fan.page.getByTestId('post-composer').count()) === 0);
    await fan.page.getByRole('button', { name: 'Follow' }).click();
    await fan.page.getByRole('button', { name: 'Following' }).waitFor();
    check('following updates the count', (await fan.page.getByTestId('follower-count').innerText()).startsWith('1'));
    const card = fan.page.getByTestId(`profile-post-${postId}`);
    await card.getByRole('button', { name: 'Like' }).click();
    await card.getByRole('button', { name: 'Unlike' }).waitFor();
    for (let i = 0; i < 20 && sql(`SELECT COUNT(*) FROM profile_post_likes WHERE post_id = ${postId}`) !== '1'; i++) await fan.page.waitForTimeout(200);
    check('liking a post counts it', (await card.getByTestId('like-count').innerText()) === '1' && sql(`SELECT COUNT(*) FROM profile_post_likes WHERE post_id = ${postId}`) === '1');
    await card.getByRole('textbox', { name: 'Add a comment' }).fill('Can’t wait — the demo was 🔥');
    await card.getByRole('button', { name: 'Send' }).click();
    await card.getByText('the demo was').waitFor({ timeout: 15000 });
    check('commenting shows the comment under the post', (await card.innerText()).includes('Tess Trader'));
    const fanProfile = await (await fetch(`${BASE}/next/profile/${fan.id}`)).text();
    check('a Trader\'s profile is social too: followers and a Posts section', fanProfile.includes('data-testid="follower-count"') && fanProfile.includes('profile-posts-title'));

    // The Artist is notified, then removes a comment on their post
    await ari.page.goto(`${BASE}/next/notifications`, { waitUntil: 'networkidle' });
    const notes = await ari.page.locator('#main-content').innerText();
    check('the Artist is notified of the new follower and the comment', notes.includes('Tess Trader started following you') && notes.includes('Tess Trader commented on your post'));
    await fan.page.goto(`${BASE}/next/notifications`, { waitUntil: 'networkidle' });
    check('the follower is notified of the Artist\'s new post', (await fan.page.locator('#main-content').innerText()).includes('Nova Reyes posted on their Artist profile'));
    await fan.page.goto(`${BASE}/next/feed`, { waitUntil: 'networkidle' });
    const artistCard = fan.page.getByTestId('feed-card-profile_post').filter({ hasText: 'Night Bus' });
    check('the Artist\'s post is on the Feed, marked as an Artist post', (await artistCard.count()) === 1 && (await artistCard.innerText()).includes('Artist posted'));
    await ari.page.goto(`${BASE}/next/profile/${ari.id}`, { waitUntil: 'networkidle' });
    const commentId = sql(`SELECT id FROM profile_post_comments WHERE post_id = ${postId}`);
    ari.page.once('dialog', (d) => d.accept());
    await ari.page.getByTestId(`profile-comment-${commentId}`).getByRole('button', { name: 'Delete' }).click();
    await ari.page.getByTestId(`profile-comment-${commentId}`).waitFor({ state: 'detached', timeout: 15000 });
    check('the Artist can remove a comment on their own post', sql(`SELECT deleted_at IS NOT NULL FROM profile_post_comments WHERE id = ${commentId}`) === 't');

    // Every player can post; comments need an account
    r = await fan.api.post(`${BASE}/api/next/profile-posts`, { data: { body: 'Called Nova early 🔥' } });
    check('a Trader can post on their own profile', r.status() === 201 || r.ok());
    r = await (await request.newContext({ baseURL: BASE })).post(`/api/next/profile-posts/${postId}/comments`, { data: { body: 'anon' } });
    check('a signed-out visitor can\'t comment', r.status() === 401);
    r = await fan.api.post(`${BASE}/api/next/profile-follow/${fan.id}`, { data: { follow: true } });
    check('nobody can follow themselves', r.status() >= 400);
    r = await ari.api.post(`${BASE}/api/next/profile-follow/${fan.id}`, { data: { follow: true } });
    check('…but anyone can follow a Trader', r.ok() && (await r.json()).followers === 1);
    await ari.page.goto(`${BASE}/next/feed`, { waitUntil: 'networkidle' });
    check('a Trader\'s post reaches the Feed of people who follow them', (await ari.page.getByTestId('feed-card-profile_post').filter({ hasText: 'Called Nova early' }).count()) === 1);
    const outsider = await player('Out Sider', 'outsider@example.com');
    await outsider.api.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
    await outsider.api.post(`${BASE}/api/next/onboarding/complete`);
    await outsider.page.goto(`${BASE}/next/feed`, { waitUntil: 'networkidle' });
    const outsiderPosts = outsider.page.getByTestId('feed-card-profile_post');
    check('…but not of people who don\'t, while the Artist\'s post reaches everyone',
      (await outsiderPosts.filter({ hasText: 'Called Nova early' }).count()) === 0 && (await outsiderPosts.filter({ hasText: 'Night Bus' }).count()) === 1);
    r = await founder.patch(`/api/admin/users/${fan.id}/account-type`, { data: { type: 'artist', status: 'approved' } });
    check('an admin can\'t make an approved Artist with no NEXT stock from the Users page', r.status() === 400 && /no NEXT stock/.test((await r.json()).error || ''));

    // Reports: three people hide it, an admin restores it
    for (const n of [1, 2, 3]) {
      const rep = await player(`Reporter ${n}`, `rep${n}@example.com`);
      await rep.api.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
      await rep.api.post(`${BASE}/api/next/profile-reports`, { data: { kind: 'post', id: postId, reason: 'test report' } });
    }
    check('three reports hide the post for everyone', !(await (await fetch(`${BASE}/next/profile/${ari.id}`)).text()).includes('Night Bus'));
    const admin = await (await browser.newContext({ storageState: await founder.storageState(), viewport: { width: 1280, height: 900 } })).newPage();
    admin.on('pageerror', (e) => errors.push(String(e)));
    await admin.goto(`${BASE}/admin/feed-reports`, { waitUntil: 'networkidle' });
    const row = admin.getByTestId(`profile-report-post-${postId}`);
    check('the admin sees the reported post, hidden, with reasons', (await row.innerText()).includes('Night Bus') && (await row.innerText()).includes('Hidden') && (await row.innerText()).includes('test report'));
    await row.getByRole('button', { name: 'Restore' }).click();
    await row.waitFor({ state: 'detached', timeout: 15000 });
    check('restoring brings it back', (await (await fetch(`${BASE}/next/profile/${ari.id}`)).text()).includes('Night Bus'));
    check('…and is in the audit log', sql(`SELECT COUNT(*) FROM admin_audit_log WHERE action = 'profile_post_restored'`) === '1');

    // Edit profile: photo upload and bio (a Trader, on a phone)
    await fan.page.goto(`${BASE}/next/profile/${fan.id}`, { waitUntil: 'networkidle' });
    await fan.page.getByTestId('edit-profile').click();
    const editor = fan.page.getByTestId('profile-editor');
    const pngBytes = await require('sharp')({ create: { width: 640, height: 480, channels: 3, background: '#d2603a' } }).png().toBuffer();
    await editor.locator('input[type=file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: pngBytes });
    check('a player uploads a profile photo', await until(async () => /^\/api\/images\/\d+$/.test(sql(`SELECT avatar_url FROM users WHERE id = ${fan.id}`))));
    const avatarUrl = sql(`SELECT avatar_url FROM users WHERE id = ${fan.id}`);
    const served = await fetch(`${BASE}${avatarUrl}`);
    const servedBytes = Buffer.from(await served.arrayBuffer());
    check('…which is served as a re-encoded JPEG', served.ok && served.headers.get('content-type') === 'image/jpeg' && servedBytes[0] === 0xff && servedBytes[1] === 0xd8);
    await editor.getByLabel('Bio').fill('Found Nova before the Night Bus drop.');
    await editor.getByRole('button', { name: 'Save bio' }).click();
    check('…and writes a bio that shows on their profile', await until(async () => (await (await fetch(`${BASE}/next/profile/${fan.id}`)).text()).includes('Found Nova before the Night Bus drop.')));
    r = await fan.api.post(`${BASE}/api/account/photo`, { multipart: { photo: { name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') } } });
    check('a non-photo upload is refused', r.status() === 415);

    // Blocking: the Artist blocks the Trader
    await ari.page.goto(`${BASE}/next/profile/${fan.id}`, { waitUntil: 'networkidle' });
    await ari.page.getByTestId('profile-menu').click();
    await ari.page.getByRole('menuitem', { name: /^Block/ }).click();
    await ari.page.getByRole('button', { name: 'Block', exact: true }).click();
    check('the Artist blocks the Trader from the ··· menu', await until(async () => sql(`SELECT COUNT(*) FROM user_blocks WHERE blocker_id = ${ari.id} AND blocked_id = ${fan.id}`) === '1'));
    check('…which ends their follows both ways', sql(`SELECT COUNT(*) FROM profile_follows WHERE (follower_id = ${ari.id} AND followee_id = ${fan.id}) OR (follower_id = ${fan.id} AND followee_id = ${ari.id})`) === '0');
    r = await fan.api.post(`${BASE}/api/next/profile-follow/${ari.id}`, { data: { follow: true } });
    check('…the blocked Trader can\'t follow back', r.status() === 403);
    r = await fan.api.post(`${BASE}/api/next/profile-posts/${postId}/comments`, { data: { body: 'still here' } });
    check('…or comment on the Artist\'s posts', r.status() === 404);
    await fan.page.goto(`${BASE}/next/profile/${ari.id}`, { waitUntil: 'networkidle' });
    check('…and sees no posts on the Artist\'s profile', (await fan.page.getByTestId('profile-restricted').count()) === 1 && !(await fan.page.locator('#main-content').innerText()).includes('Night Bus'));
    await ari.page.goto(`${BASE}/settings`, { waitUntil: 'networkidle' });
    check('the Artist sees them under Settings → Blocked', (await ari.page.getByTestId('blocked-list').innerText()).includes('Tess Trader'));
    await ari.page.getByTestId('blocked-list').getByRole('button', { name: 'Unblock' }).click();
    check('…and can unblock', await until(async () => sql(`SELECT COUNT(*) FROM user_blocks WHERE blocker_id = ${ari.id}`) === '0'));

    // Reporting a profile
    await fan.page.goto(`${BASE}/next/profile/${ari.id}`, { waitUntil: 'networkidle' });
    await fan.page.getByTestId('profile-menu').click();
    await fan.page.getByRole('menuitem', { name: 'Report profile' }).click();
    await fan.page.getByLabel(/What.s wrong with this profile/).fill('test profile report');
    await fan.page.getByRole('button', { name: 'Send report' }).click();
    check('a player reports a profile', await until(async () => sql(`SELECT COUNT(*) FROM profile_reports WHERE target_kind = 'profile' AND target_id = ${ari.id}`) === '1'));
    await admin.goto(`${BASE}/admin/feed-reports`, { waitUntil: 'networkidle' });
    const reported = admin.getByTestId(`reported-profile-${ari.id}`);
    check('…the admin sees it under Reported profiles', (await reported.innerText()).includes('test profile report'));
    await reported.getByRole('button', { name: 'Dismiss' }).click();
    check('…and can dismiss it (logged)', await until(async () => sql(`SELECT COUNT(*) FROM admin_audit_log WHERE action = 'profile_reports_dismissed'`) === '1'));

    check('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    check('suite ran without errors', false, String((e && e.stack) || e) + '\n' + log.slice(-2000));
  } finally {
    try { await browser?.close(); } catch {}
    try { process.kill(-server.pid, 'SIGKILL'); } catch {}
    try { execFileSync('psql', [DEV_DB, '-c', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`], { stdio: 'ignore' }); } catch {}
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
