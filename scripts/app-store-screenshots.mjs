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
import { seedDemo } from './demo-seed.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require('sharp');
const { Client } = require('pg');
const { ROOT, DEV_DB } = require('../e2e/env');

const PORT = 3142;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `appstore_shots_${Date.now()}`;
const OUT = path.join(ROOT, 'docs', 'app-store', 'screenshots');
const PW = 'screenshots-pass-9';
mkdirSync(OUT, { recursive: true });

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
    const { artistIds, maya, rest } = await seedDemo({ BASE, sql, PW });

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
