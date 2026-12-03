// Scout review of a discovery candidate, end to end: the queue shows a draft NEXT Score from the candidate's
// YouTube numbers; "Review & rate" opens every factor pre-filled with its reason; approving needs the reviewer to
// confirm they listened; the artist goes onto NEXT with exactly the reviewer's ratings. The API refuses an
// approval without ratings or the confirmation.
// Run: node e2e/run-all.js scout-review
const { spawn, execFileSync } = require('child_process');
const { chromium, request } = require('playwright');
const { ROOT, DEV_DB } = require('./env');

const PORT = 3126;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `e2e_scout_review_${Date.now()}`;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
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
    const r0 = await founder.post('/api/auth/signup', { data: { name: 'Founder', email: 'founder@example.com', password: 'scout-review-9', tosAccepted: true, privacyAccepted: true } });
    await founder.post('/api/next/account-type', { data: { type: 'trader' } });
    check('the founder signs up', r0.status() === 201);
    await founder.post('/api/next/onboarding/complete');
    // a candidate as the YouTube scan records one
    sql(`INSERT INTO discovery_candidates (source, name, yt_video_id, yt_channel_id, yt_channel_title, yt_genre, yt_view_count, yt_like_count, yt_comment_count,
      yt_channel_subscriber_count, yt_views_per_day, yt_like_rate, yt_comment_rate, yt_views_per_subscriber, yt_hype_comment_rate, yt_comments_analyzed,
      flagged_reason, status, discovered_at) VALUES ('youtube', 'Review Me', 'vid-review-1', 'chan-review-1', 'Review Me', 'pop', 19200, 1000, 115,
      12000, 4000, 0.052, 0.006, 1.6, 0.35, 20, 'A new release travelling well', 'new', '${new Date().toISOString()}')`);
    const candId = Number(sql(`SELECT id FROM discovery_candidates WHERE yt_channel_id = 'chan-review-1'`));

    browser = await chromium.launch();
    const page = await (await browser.newContext({ storageState: await founder.storageState(), viewport: { width: 1280, height: 1000 } })).newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}/discovery`);
    const draft = await page.getByTestId('draft-score').first().innerText().catch(() => '');
    check('the queue shows a draft NEXT Score from YouTube data', /Draft NEXT Score \d/.test(draft), draft);
    await page.getByRole('button', { name: 'Review & rate' }).first().click();
    const panel = page.getByTestId('candidate-rating');
    check('Review & rate opens all eight factors, pre-filled', (await panel.locator('input[type=range]').count()) === 8);
    check('…marking which come from data and which need a listen', (await panel.getByText('from data', { exact: true }).count()) === 4 && (await panel.getByText('needs a listen', { exact: true }).count()) === 4);
    check('…with the reason for a data factor', /1\.60× the channel's subscribers/.test(await panel.innerText()));
    const approve = panel.getByRole('button', { name: /Approve onto NEXT with Score/ });
    check('approving is blocked until the reviewer confirms they listened', await approve.isDisabled());
    const talent = panel.locator('#rate-' + candId + '-music_talent');
    await talent.focus();
    for (let i = 0; i < 4; i++) await talent.press('ArrowRight');   // 5 → 9, as a reviewer would after listening
    const total = await panel.getByTestId('rating-total').innerText();
    await panel.getByLabel(/I listened to their music/).check();
    await approve.click();
    await page.waitForURL(/\/artists\/\d+/, { timeout: 15000 });
    const artistId = Number(page.url().match(/\/artists\/(\d+)/)[1]);
    const row = sql(`SELECT music_talent, growth_velocity, engagement_quality, original_song_response, commercial_potential, professionalism FROM artists WHERE id = ${artistId}`);
    check('the artist is created with exactly the reviewer\'s ratings', row === '9|8|9|8|5|5', row);
    const pub = await (await fetch(`${BASE}/next/artists/${artistId}`)).text();
    check('…and is on NEXT with that Score', pub.includes('Review Me') && pub.includes(total), `score ${total}`);
    const note = sql(`SELECT COUNT(*) FROM contact_log WHERE artist_id = ${artistId} AND message LIKE 'Rated by Founder on approval%'`);
    check('the artist\'s log records who rated it on approval', note === '1');

    // the API needs the ratings and the confirmation
    sql(`INSERT INTO discovery_candidates (source, name, yt_channel_id, flagged_reason, status, discovered_at) VALUES ('youtube', 'Unrated', 'chan-review-2', 'x', 'new', '${new Date().toISOString()}')`);
    const id2 = Number(sql(`SELECT id FROM discovery_candidates WHERE yt_channel_id = 'chan-review-2'`));
    let r = await founder.patch(`/api/discovery/candidates/${id2}`, { data: { action: 'approve' } });
    check('the API refuses an approval with no ratings', r.status() === 400);
    const ratings = { music_talent: 6, growth_velocity: 5, engagement_quality: 5, original_song_response: 5, brand_personality: 5, content_consistency: 5, commercial_potential: 5, professionalism: 5 };
    r = await founder.patch(`/api/discovery/candidates/${id2}`, { data: { action: 'approve', ratings } });
    check('…or without confirming a listen', r.status() === 400);
    r = await founder.patch(`/api/discovery/candidates/${id2}`, { data: { action: 'approve', ratings, listened: true } });
    check('…and accepts both', r.ok());
    // approving from data only: on NEXT now, labelled for players until a Scout rates them
    sql(`INSERT INTO discovery_candidates (source, name, yt_channel_id, yt_views_per_day, yt_like_rate, yt_views_per_subscriber, yt_channel_subscriber_count, flagged_reason, status, discovered_at)
      VALUES ('youtube', 'Data Draft Artist', 'chan-review-3', 2000, 0.04, 0.9, 8000, 'x', 'new', '${new Date().toISOString()}')`);
    await page.goto(`${BASE}/discovery`);
    const card = page.locator('div.card', { hasText: 'Data Draft Artist' }).first();
    await card.getByRole('button', { name: 'Review & rate' }).click();
    await card.getByRole('button', { name: 'Approve from data only' }).click();
    await page.waitForURL(/\/artists\/\d+/, { timeout: 15000 });
    const draftId = Number(page.url().match(/\/artists\/(\d+)/)[1]);
    const draftPage = await (await fetch(`${BASE}/next/artists/${draftId}`)).text();
    check('"Approve from data only" puts the artist on NEXT, labelled "Scout review pending"', draftPage.includes('Data Draft Artist') && /Scout review pending/.test(draftPage));
    check('…and a Scout-rated artist has no such label', !(await (await fetch(`${BASE}/next/artists/${artistId}`)).text()).includes('Scout review pending'));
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
