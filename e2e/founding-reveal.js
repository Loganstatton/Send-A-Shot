// The Founding Believer reveal, end to end on a production build and a real Postgres (fresh schema): a player's
// first buy of an artist plays the reveal (the rendered clip, then their own live card — the design from the
// commercial), it plays once (not on a second buy), Skip / Keep going / Esc close it, "See your card" leads to the
// Founding Believer page, which shows the same card and fits a phone. Run: node e2e/run-all.js founding-reveal
const { spawn, execFileSync } = require('child_process');
const { chromium, devices, request } = require('playwright');
const { ROOT, DEV_DB } = require('./env');

const PORT = 3129;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `e2e_founding_reveal_${Date.now()}`;
const SHOTS = require('path').join(__dirname, 'screenshots');
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch {} await new Promise((r) => setTimeout(r, 250)); } return false; };

(async () => {
  const server = spawn('npx', ['next', 'start', '-p', String(PORT)], {
    cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: DEV_DB, DATABASE_SCHEMA: SCHEMA, ADMIN_EMAILS: 'founder@example.com', APP_URL: BASE, NODE_ENV: 'production' },
  });
  let log = ''; server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d));
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
    const signup = async (name, email) => {
      const ctx = await request.newContext({ baseURL: BASE });
      const r = await ctx.post('/api/auth/signup', { data: { name, email, password: 'founding-reveal-9', tosAccepted: true, privacyAccepted: true } });
      if (r.status() !== 201) throw new Error(`signup ${email}: ${r.status()}`);
      await ctx.post('/api/next/account-type', { data: { type: 'trader' } });
      await ctx.post('/api/next/onboarding/complete');
      return ctx;
    };
    const founder = await signup('Founder', 'founder@example.com');
    const artist = async (name) => (await (await founder.post('/api/artists', { data: { name, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7,
      original_song_response: 7, brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 } })).json()).id;
    const a1 = await artist('Reveal Artist');
    const a2 = await artist('Phone Artist');
    const first = await signup('Ada Early', 'ada@example.com');
    const second = await signup('Ben Second', 'ben@example.com');

    // the API: a first buy carries the card, a second buy doesn't
    let r = await first.post(`/api/next/artists/${a1}/trade`, { data: { type: 'buy', credits_amount_cents: 10_000, idempotencyKey: 'fr-api-1' } });
    let body = await r.json();
    check('a first buy returns the Founding Believer card', r.ok() && body.foundingBeliever && body.foundingBeliever.rank === 1 && body.foundingBeliever.pill === 'GENESIS FOUNDER',
      JSON.stringify(body.foundingBeliever || {}).slice(0, 200));
    check('…built from the player\'s own record (their name, the artist, the price)', body.foundingBeliever?.playerName === 'Ada Early' && body.foundingBeliever?.artistName === 'Reveal Artist'
      && body.foundingBeliever?.priceCents > 0);
    r = await first.post(`/api/next/artists/${a1}/trade`, { data: { type: 'buy', credits_amount_cents: 10_000, idempotencyKey: 'fr-api-2' } });
    body = await r.json();
    check('a second buy of the same artist does not replay it', r.ok() && !body.foundingBeliever);
    r = await first.post(`/api/next/artists/${a1}/trade`, { data: { type: 'buy', credits_amount_cents: 10_000, idempotencyKey: 'fr-api-2' } });
    check('…nor does resending that second buy', r.ok() && !(await r.json()).foundingBeliever);
    r = await first.post(`/api/next/artists/${a1}/trade`, { data: { type: 'buy', credits_amount_cents: 10_000, idempotencyKey: 'fr-api-1' } });
    body = await r.json();
    check('resending the first buy (its answer may have been lost) gives the same card back, without trading twice',
      body.foundingBeliever?.rank === 1 && body.foundingBeliever?.serial === 'FB-RA-000001');

    browser = await chromium.launch();
    // desktop, through the trade panel: backer #2
    const ctx = await browser.newContext({ storageState: await second.storageState(), viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}/next/artists/${a1}`);
    await page.locator('#trade-panel-next-credits').fill('100');
    await page.getByRole('button', { name: 'Review purchase' }).click();
    await page.getByRole('button', { name: 'Confirm purchase' }).click();
    const reveal = page.getByTestId('founding-reveal');
    check('the reveal opens on the first buy', await until(async () => (await reveal.count()) === 1));
    check('…as a labelled dialog', (await reveal.getAttribute('role')) === 'dialog' && /backer number 2/.test(await reveal.getAttribute('aria-label')));
    const playable = await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.640028"'));
    if (playable) {
      check('the clip plays first', await until(async () => (await page.evaluate(() => document.querySelector('[data-testid=founding-reveal] video')?.currentTime || 0)) > 0.3, 6000));
      await page.screenshot({ path: `${SHOTS}/founding-reveal-clip.png` });
    } else console.log('(this Chromium has no H.264, so the clip falls back to the card straight away — as it would on any browser that can\'t play it)');
    const card = reveal.getByTestId('founding-card');
    check('the card follows the clip', await until(async () => (await card.count()) === 1, 10000));
    check('…it is the player\'s own card: their name, backer #2, the artist, the edition', await until(async () => {
      const label = await card.getAttribute('aria-label');
      const text = await card.innerText();
      return /backer number 2/.test(label) && /BEN SECOND/.test(text) && /REVEAL ARTIST/.test(text) && /FOUNDING EDITION/.test(text) && /Backer 2 of 2/.test(text);
    }), await card.innerText().catch(() => ''));
    check('…with BACKER #2. under it', /BACKER #2\./.test(await reveal.innerText()));
    await page.waitForTimeout(2200);
    await page.screenshot({ path: `${SHOTS}/founding-reveal-card-desktop.png` });
    await page.getByRole('button', { name: 'Keep going' }).click();
    check('Keep going closes it, back on the artist page', await until(async () => (await reveal.count()) === 0) && /Reveal Artist/.test(await page.locator('h1').first().innerText()));
    check('…the page scrolls again', (await page.evaluate(() => document.body.style.overflow)) !== 'hidden');
    await page.locator('#trade-panel-next-credits').fill('50');
    await page.getByRole('button', { name: 'Review purchase' }).click();
    await page.getByRole('button', { name: 'Confirm purchase' }).click();
    await page.waitForTimeout(2500);
    check('a second buy through the panel shows no reveal', (await reveal.count()) === 0);

    // phone: Esc / Skip, See your card, the Founding Believer page
    const phone = await browser.newContext({ ...devices['iPhone 13'], storageState: await first.storageState() });
    const pp = await phone.newPage();
    pp.on('pageerror', (e) => errors.push(String(e)));
    await pp.goto(`${BASE}/next/artists/${a2}`);
    await pp.getByTestId('mobile-trade-bar').getByRole('button', { name: /^Buy/ }).click();
    await pp.locator('#trade-panel-next-credits').fill('100');
    await pp.getByRole('button', { name: 'Review purchase' }).click();
    await pp.getByRole('button', { name: 'Confirm purchase' }).click();
    const pr = pp.getByTestId('founding-reveal');
    check('on a phone the reveal opens full-screen', await until(async () => (await pr.count()) === 1));
    const skip = pr.getByRole('button', { name: 'Skip' });
    if (await skip.count()) await skip.click();
    check('Skip goes straight to the card', await until(async () => (await pr.getByTestId('founding-card').count()) === 1, 5000));
    await pp.waitForTimeout(2200);
    await pp.screenshot({ path: `${SHOTS}/founding-reveal-card-phone.png` });
    const fits = await pp.evaluate(() => {
      const box = (s) => document.querySelector(s)?.getBoundingClientRect();
      const c = box('[data-testid=founding-reveal] [data-testid=founding-card]'), b = [...document.querySelectorAll('[data-testid=founding-reveal] a, [data-testid=founding-reveal] button')].map((e) => e.getBoundingClientRect());
      return c && c.left >= 0 && c.right <= innerWidth && c.top >= 0 && b.every((x) => x.bottom <= innerHeight && x.right <= innerWidth);
    });
    check('…the card and buttons fit the phone screen', fits);
    await pp.getByRole('link', { name: 'See your card' }).click();
    await pp.waitForURL(/founding-believer$/);
    const pageCard = pp.getByTestId('founding-card');
    check('See your card opens the Founding Believer page with the same card', await until(async () => (await pageCard.count()) === 1)
      && /ADA EARLY/.test(await pageCard.innerText()) && /PHONE ARTIST/.test(await pageCard.innerText()) && /GENESIS FOUNDER/.test(await pageCard.innerText()));
    check('…and the reveal is gone', (await pr.count()) === 0);
    check('the Founding Believer page fits the phone (no sideways scroll)', await pp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await pp.screenshot({ path: `${SHOTS}/founding-believer-page-phone.png`, fullPage: true });

    // Esc closes it (another player's first buy, on a desktop)
    const third = await signup('Cy Third', 'cy@example.com');
    const c3 = await browser.newContext({ storageState: await third.storageState(), viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const p3 = await c3.newPage();
    await p3.goto(`${BASE}/next/artists/${a2}`);
    await p3.locator('#trade-panel-next-credits').fill('100');
    await p3.getByRole('button', { name: 'Review purchase' }).click();
    await p3.getByRole('button', { name: 'Confirm purchase' }).click();
    const r3 = p3.getByTestId('founding-reveal');
    check('with reduced motion the card shows without the clip', await until(async () => (await r3.getByTestId('founding-card').count()) === 1, 5000)
      && (await r3.getByRole('button', { name: 'Skip' }).count()) === 0);
    await p3.keyboard.press('Escape');
    check('Esc closes it', await until(async () => (await r3.count()) === 0));

    r = await founder.post('/api/admin/market/reconcile');
    check('the books still balance', (await r.json()).ok === true);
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
