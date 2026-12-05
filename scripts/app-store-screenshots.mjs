// App Store screenshots (docs/APP-STORE-SUBMISSION.md §5): 1320×2868, the 6.9-inch iPhone size. Runs the
// production build on a local port against a fresh schema in the local dev database, fills it with made-up demo
// artists and players through the app's own API (no production data, no real people), and captures each screen at
// the app's real size (440×956 points at 3×). Usage, from the repo root:
//   npm run db:dev && npm run build && node scripts/app-store-screenshots.mjs
// Output: docs/app-store/screenshots/*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, request } = require('playwright');
const sharp = require('sharp');
const { Client } = require('pg');
const { ROOT, DEV_DB } = require('../e2e/env');

const PORT = 3142;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `appstore_shots_${Date.now()}`;
const OUT = path.join(ROOT, 'docs', 'app-store', 'screenshots');
const PW = 'screenshots-pass-9';
mkdirSync(OUT, { recursive: true });

// Made-up artists. Their pictures are abstract cover art drawn here, so nobody real appears.
const ARTISTS = [
  { name: 'Juno Marrow', genre: 'Indie Pop', bio: 'Bedroom pop about late trains and loud hearts. Debut EP out now.', colors: ['#ff6a3d', '#6b2bd9'] },
  { name: 'Kai Solace', genre: 'R&B', bio: 'Slow-burn R&B from Atlanta. Writing every song on a borrowed Rhodes.', colors: ['#1fb5a5', '#13294b'] },
  { name: 'Rue Delgado', genre: 'Alternative', bio: 'Fuzz guitars, soft vocals. Three-piece from Tucson.', colors: ['#f2c14e', '#a1283d'] },
  { name: 'Tessa Vale', genre: 'Pop', bio: 'Big choruses for small rooms. Next single in two weeks.', colors: ['#ff8fb1', '#3a1c71'] },
  { name: 'Odell Price', genre: 'Hip-Hop', bio: 'Detroit storyteller. Beats made on a phone, verses made on the bus.', colors: ['#9be15d', '#00525c'] },
  { name: 'Lumen Park', genre: 'Electronic', bio: 'Warm synths and field recordings from the Oregon coast.', colors: ['#7ad7f0', '#25184d'] },
];
const PLAYERS = ['Maya Brooks', 'Devon Hale', 'Priya Natarajan', 'Sam Okafor', 'Lena Fischer', 'Marco Silva', 'Ava Chen', 'Theo Grant'];

async function coverArt([a, b], seed) {
  const r = (n) => ((Math.sin(seed * 97 + n * 13) + 1) / 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900">
    <defs><radialGradient id="g" cx="${30 + r(1) * 40}%" cy="${30 + r(2) * 40}%" r="80%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="40"/></filter></defs>
    <rect width="900" height="900" fill="url(#g)"/>
    <circle cx="${200 + r(3) * 500}" cy="${200 + r(4) * 500}" r="${180 + r(5) * 120}" fill="${b}" opacity="0.55" filter="url(#blur)"/>
    <circle cx="${200 + r(6) * 500}" cy="${200 + r(7) * 500}" r="${90 + r(8) * 90}" fill="#fff" opacity="0.18" filter="url(#blur)"/>
    <path d="M0 ${600 + r(9) * 200} Q 450 ${450 + r(10) * 200} 900 ${600 + r(11) * 200} L900 900 L0 900Z" fill="#000" opacity="0.25"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

async function main() {
  const db = new Client({ connectionString: DEV_DB });
  await db.connect();
  const sql = async (q, p = []) => { await db.query(`SET search_path=${SCHEMA}`); return (await db.query(q, p)).rows; };
  const server = spawn('npx', ['next', 'start', '-p', String(PORT)], {
    cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: DEV_DB, DATABASE_SCHEMA: SCHEMA, ADMIN_EMAILS: 'founder@example.com', APP_URL: BASE, NODE_ENV: 'production' },
  });
  let log = ''; server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d));
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
    const founder = await request.newContext({ baseURL: BASE });
    await founder.post('/api/auth/signup', { data: { name: 'Founder', email: 'founder@example.com', password: PW, tosAccepted: true, privacyAccepted: true } });

    // Artists sign up, apply, get approved; each uploads cover art.
    const artistIds = [];
    for (const [i, a] of ARTISTS.entries()) {
      const ctx = await request.newContext({ baseURL: BASE });
      const email = `artist${i}@example.com`;
      const s = await ctx.post('/api/auth/signup', { data: { name: a.name, email, password: PW, tosAccepted: true, privacyAccepted: true } });
      const userId = (await s.json()).id;
      await ctx.post('/api/next/account-type', { data: { type: 'artist', application: { stageName: a.name, genre: a.genre, links: [`https://example.com/${a.name.toLowerCase().replace(/\s+/g, '-')}`], bio: a.bio, noAi: true, termsAccepted: true } } });
      const [app] = await sql('SELECT id FROM account_applications WHERE user_id = $1', [userId]);
      const r = await founder.patch(`/api/admin/applications/${app.id}`, { data: { decision: 'approved', codeSeen: true, createListing: true } });
      if (!r.ok()) throw new Error(`approve ${a.name}: ${r.status()} ${await r.text()}`);
      const [artist] = await sql('SELECT id FROM artists WHERE claimed_by_user_id = $1', [userId]);
      artistIds.push(Number(artist.id));
      const up = await ctx.post(`/api/next/my-artist/${artist.id}/photo/upload`, { multipart: { photo: { name: 'cover.jpg', mimeType: 'image/jpeg', buffer: await coverArt(a.colors, i + 1) }, rightsConfirmed: 'true' } });
      if (!up.ok()) throw new Error(`photo ${a.name}: ${up.status()} ${await up.text()}`);
      await ctx.post(`/api/next/profile-posts`, { data: { body: [`New single out Friday. First listen is on NEXT 🎧`, `Thank you to everyone who backed me this week. You found me first.`][i % 2] } });
    }

    // A Scout has listened to each and saved ratings (the same thing staff do after approving), so Scores vary.
    for (const [i, id] of artistIds.entries()) {
      const v = (n) => 5 + ((i * 3 + n * 5) % 4);   // 5–8: good, not perfect
      await sql(`UPDATE artists SET music_talent = $2, growth_velocity = $3, engagement_quality = $4, original_song_response = $5,
        brand_personality = $6, content_consistency = $7, commercial_potential = $8, professionalism = $9, score_source = NULL WHERE id = $1`,
        [id, v(1), v(2), v(3), v(4), v(5), v(6), v(7), v(8)]);
    }

    // Players: verified Traders who back artists at different times.
    const players = [];
    for (const [i, name] of PLAYERS.entries()) {
      const ctx = await request.newContext({ baseURL: BASE });
      const s = await ctx.post('/api/auth/signup', { data: { name, email: `player${i}@example.com`, password: PW, tosAccepted: true, privacyAccepted: true } });
      const id = (await s.json()).id;
      await ctx.post('/api/next/account-type', { data: { type: 'trader' } });
      await ctx.post('/api/next/onboarding/complete');
      players.push({ ctx, id, name });
    }
    await sql("UPDATE users SET email_verified_at = to_char(now(), 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') WHERE account_type = 'trader'");
    let key = 0;
    const buy = async (p, artistIdx, cents) => {
      const r = await p.ctx.post(`/api/next/artists/${artistIds[artistIdx]}/trade`, { data: { type: 'buy', credits_amount_cents: cents, idempotencyKey: `shot-${key++}` } });
      if (!r.ok()) throw new Error(`buy ${p.name}: ${r.status()} ${await r.text()}`);
    };
    const sell = async (p, artistIdx, cents) => p.ctx.post(`/api/next/artists/${artistIds[artistIdx]}/trade`, { data: { type: 'sell', credits_amount_cents: cents, idempotencyKey: `shot-${key++}` } });
    const [maya, ...rest] = players;
    await buy(maya, 0, 150_000); await buy(maya, 3, 80_000); await buy(maya, 4, 60_000);
    for (let round = 0; round < 6; round++) {
      for (const [j, p] of rest.entries()) {
        const a = (j + round) % ARTISTS.length;
        if (a === 2) continue;                     // leave Rue Delgado with spots left, for the reveal shot
        await buy(p, a, 20_000 + ((j * 7 + round * 3) % 9) * 9_000);
        if ((j + round) % 4 === 3) await sell(p, a, 15_000);
      }
    }
    // Spread the history over the last three weeks so charts and "this week" read like a real market.
    await sql(`WITH ordered AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS n, COUNT(*) OVER () AS total FROM next_market_events)
      UPDATE next_market_events e SET created_at = to_char(now() - ((o.total - o.n) * interval '21 days' / o.total), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      FROM ordered o WHERE o.id = e.id`);
    await sql(`WITH ordered AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS n, COUNT(*) OVER () AS total FROM next_price_history)
      UPDATE next_price_history h SET recorded_at = to_char(now() - ((o.total - o.n) * interval '21 days' / o.total), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      FROM ordered o WHERE o.id = h.id`);
    await maya.ctx.patch('/api/account/bio', { data: { bio: 'Finding them before the charts do. Indie pop and anything with a Rhodes.' } });
    const post = await maya.ctx.post('/api/next/profile-posts', { data: { body: 'Called Juno Marrow three weeks ago. Founding card #1 🔥' } });
    const mayaPost = (await post.json()).id;
    for (const p of rest.slice(0, 5)) await p.ctx.post(`/api/next/profile-follow/${maya.id}`, { data: { follow: true } });
    await rest[0].ctx.post(`/api/next/profile-posts/${mayaPost}/comments`, { data: { body: 'Respect. I got in a week later 😅' } });
    for (const p of rest.slice(0, 6)) await p.ctx.post(`/api/next/profile-posts/${mayaPost}/like`, { data: { liked: true } });

    // Capture, signed in as Maya, at the app's size.
    browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' });
    await ctx.addCookies((await maya.ctx.storageState()).cookies);
    const page = await ctx.newPage();
    const shot = async (file, url, prep) => {
      if (url) await page.goto(`${BASE}${url}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      if (prep) await prep();
      await page.screenshot({ path: path.join(OUT, file) });
      const m = await sharp(path.join(OUT, file)).metadata();
      console.log(`${file} ${m.width}×${m.height}`);
    };
    await shot('1-discover.png', '/next');
    await shot('2-artist.png', `/next/artists/${artistIds[0]}`);
    // The reveal: Maya backs Rue Delgado and is their first backer.
    await page.goto(`${BASE}/next/artists/${artistIds[2]}`, { waitUntil: 'networkidle' });
    await page.getByTestId('mobile-trade-bar').getByRole('button', { name: /^Buy/ }).click();
    const amount = page.locator('#trade-panel-next-credits');
    await amount.waitFor({ timeout: 10000 });
    await amount.fill('500');
    await page.getByRole('button', { name: 'Review purchase' }).click();
    await page.getByRole('button', { name: 'Confirm purchase' }).click();
    const reveal = page.getByTestId('founding-reveal');
    await reveal.waitFor({ timeout: 20000 });
    const skip = reveal.getByRole('button', { name: 'Skip' });
    if (await skip.count()) await skip.click();
    await reveal.getByTestId('founding-card').waitFor({ timeout: 10000 });
    await page.waitForTimeout(2200);
    await shot('3-founding-card.png');
    await shot('4-portfolio.png', '/next/portfolio');
    await shot('5-leaderboard.png', '/next/leaderboard');
    await shot('6-profile.png', `/next/profile/${maya.id}`);
    await shot('7-report-block.png', `/next/profile/${rest[1].id}`, async () => { await page.getByTestId('profile-menu').click(); await page.waitForTimeout(400); });
  } finally {
    if (browser) await browser.close();
    try { process.kill(-server.pid); } catch {}
    try { await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); } catch {}
    await db.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
