// Phase 2 live market, end to end on a production build and a real Postgres (fresh schema). One player
// watches an artist page while another trades; the watcher's page must update by itself (polling — the
// production instance is the free tier): price, anonymous trade tape, candlesticks with the TradingView
// attribution; a confirm screen reacts to a price move; a pause shows; Discover refreshes too.
// Run: node e2e/run-all.js live-market
const { spawn, execFileSync } = require('child_process');
const { chromium, request } = require('playwright');
const { ROOT, DEV_DB } = require('./env');

const PORT = 3123;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `e2e_live_market_${Date.now()}`;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch {} await new Promise((r) => setTimeout(r, 300)); } return false; };

(async () => {
  const server = spawn('npx', ['next', 'start', '-p', String(PORT)], {
    cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NEXT_MARKET_POLL_MS: '1500', DATABASE_URL: DEV_DB, DATABASE_SCHEMA: SCHEMA, ADMIN_EMAILS: 'founder@example.com', APP_URL: BASE, NODE_ENV: 'production' },
  });
  let log = ''; server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d));
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
    const signup = async (name, email) => {
      const ctx = await request.newContext({ baseURL: BASE });
      const r = await ctx.post('/api/auth/signup', { data: { name, email, password: 'live-market-9', tosAccepted: true, privacyAccepted: true } });
      await ctx.post('/api/next/account-type', { data: { type: 'trader' } });
      if (r.status() !== 201) throw new Error(`signup ${email}: ${r.status()}`);
      await ctx.post('/api/next/onboarding/complete');
      return ctx;
    };
    const founder = await signup('Founder', 'founder@example.com');
    const artistId = (await (await founder.post('/api/artists', { data: { name: 'Live Artist', genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7,
      original_song_response: 7, brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 } })).json()).id;
    const watcherApi = await signup('Wendy Watcher', 'watcher@example.com');
    const trader = await signup('Tobias Tradername', 'trader@example.com');

    browser = await chromium.launch();
    const ctx = await browser.newContext({ storageState: await watcherApi.storageState(), viewport: { width: 1280, height: 1000 } });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}/next/artists/${artistId}`);
    const status = page.getByTestId('market-status');
    check('the artist page shows the live status', await until(async () => /Updated/.test(await status.innerText())), await status.innerText());
    check('before any trade, the tape says there are none', /No trades yet/.test(await page.getByTestId('trade-tape').innerText()));

    // another player trades; the watcher's page updates by itself
    let r = await trader.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'buy', credits_amount_cents: 50_000, idempotencyKey: 'live-1' } });
    check('another player buys 500 Credits', r.ok());
    const tape = page.getByTestId('trade-tape');
    check('the watcher sees the trade on the tape without reloading', await until(async () => /A player bought \$500\.00/.test(await tape.innerText())), await tape.innerText().catch(() => ''));
    check('the tape does not name the trader', !(await page.content()).includes('Tobias'));
    check('the chart switches to candlesticks', await until(async () => (await page.getByTestId('price-candles').count()) === 1));
    check('the candlestick chart draws, with the TradingView attribution link', await until(async () => (await page.locator('[data-testid="price-candles"] canvas').count()) > 0
      && (await page.locator('[data-testid="price-candles"] a[href*="tradingview.com"]').count()) > 0));
    await page.getByRole('button', { name: '1m', exact: true }).click();
    check('the 1-minute view has candles', await until(async () => (await page.locator('[data-testid="price-candles"] canvas').count()) > 0));

    // a confirm screen that's open when the price moves goes back to review
    await page.locator('#trade-panel-next-credits').fill('100');
    await page.getByRole('button', { name: 'Review purchase' }).click();
    await page.getByRole('button', { name: 'Confirm purchase' }).waitFor();
    r = await trader.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'buy', credits_amount_cents: 200_000, idempotencyKey: 'live-2' } });
    check('with the confirm screen open, a price move sends the player back to review with a note',
      await until(async () => /The price just changed/.test(await page.locator('#trade-panel').innerText())));

    // a pause shows on the watcher's screen
    r = await founder.post('/api/admin/market/halt', { data: { artistId, action: 'halt', reason: 'e2e' } });
    check('an admin pauses the artist', r.ok());
    check('the watcher sees "Paused for a market check"', await until(async () => /Paused for a market check/.test(await status.innerText())));
    check('…and the trade panel says trading is paused', await until(async () => /paused while the market is checked/.test(await page.locator('#trade-panel').innerText())));
    await founder.post('/api/admin/market/halt', { data: { artistId, action: 'resume' } });
    check('after resuming, the status returns to updated', await until(async () => /Updated/.test(await status.innerText())));

    // the watcher's own portfolio value updates when someone else's trade moves the price
    r = await watcherApi.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'buy', credits_amount_cents: 100_000, idempotencyKey: 'live-w1' } });
    check('the watcher holds a position', r.ok());
    const portfolio = await ctx.newPage();
    await portfolio.goto(`${BASE}/next/portfolio`);
    const valueBefore = await portfolio.locator('#main-content').innerText();
    r = await trader.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'buy', credits_amount_cents: 300_000, idempotencyKey: 'live-w2' } });
    check("the watcher's portfolio value updates by itself after another player's trade",
      await until(async () => (await portfolio.locator('#main-content').innerText()) !== valueBefore), '');

    // Discover refreshes by itself too
    const discover = await ctx.newPage();
    await discover.goto(`${BASE}/next`);
    const before = await discover.content();
    r = await trader.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'sell', credits_amount_cents: 999_999_999_999, idempotencyKey: 'live-3' } });
    const priceNow = Number((await (await fetch(`${BASE}/api/next/market/pulse?artist=${artistId}`)).json()).artist.priceCents);
    const shown = '$' + (priceNow / 100).toFixed(2);
    check('Discover shows the new price without reloading', await until(async () => (await discover.content()).includes(shown) && (await discover.content()) !== before), shown);

    // the market-wide activity feed is anonymous too
    const activity = await ctx.newPage();
    await activity.goto(`${BASE}/next/activity`);
    const feed = await activity.getByTestId('market-activity-feed').innerText();
    check('the market-wide activity feed lists the trades as "A player"', /A player/.test(feed) && /Live Artist/.test(feed), '');
    check('…and never names the other player (the watcher sees only their own name, in the header)', !(await activity.content()).includes('Tobias')
      && !feed.includes('Wendy'));

    // public endpoints carry no player data
    const pulse = await (await fetch(`${BASE}/api/next/market/pulse?artist=${artistId}`)).json();
    check('the pulse endpoint is public and holds no player data', Object.keys(pulse).sort().join(',') === 'artist,fingerprint,latestSeq,serverTime' && !JSON.stringify(pulse).includes('Tobias'));
    const candles = await (await fetch(`${BASE}/api/next/artists/${artistId}/candles?interval=1m`)).json();
    check('the candles endpoint returns trade-only candles', Array.isArray(candles.candles) && candles.candles.length >= 1 && candles.candles.every((c) => c.trades > 0));
    check('an unknown interval is refused', (await fetch(`${BASE}/api/next/artists/${artistId}/candles?interval=7m`)).status === 400);
    r = await founder.post('/api/admin/market/reconcile');
    check('the books still balance (every trade logged)', (await r.json()).ok === true);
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
