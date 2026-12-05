// Beta readiness, end to end on a production build (fresh schema, invite-only signup, email not configured):
// the pages a player passes through outside /next (log in, sign up, password reset, Settings) are in NEXT's
// look; with email off, "forgot password" says so instead of promising a link; an admin can create a one-time
// reset link that works once and stops working after the password changes; small changes never read "0%".
// Run: node e2e/run-all.js beta-ready
const { spawn, execFileSync } = require('child_process');
const { chromium, request } = require('playwright');
const { ROOT, DEV_DB } = require('./env');

const PORT = 3124;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `e2e_beta_ready_${Date.now()}`;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

(async () => {
  const env = { ...process.env, DATABASE_URL: DEV_DB, DATABASE_SCHEMA: SCHEMA, ADMIN_EMAILS: 'founder@example.com', APP_URL: BASE, NODE_ENV: 'production',
    SIGNUP_MODE: 'invite', SIGNUP_INVITE_CODE: 'FOUNDER-E2E' };
  delete env.RESEND_API_KEY; delete env.EMAIL_FROM;
  const server = spawn('npx', ['next', 'start', '-p', String(PORT)], { cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env });
  let log = ''; server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d));
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
    const founder = await request.newContext({ baseURL: BASE });
    let r = await founder.post('/api/auth/signup', { data: { name: 'Founder', email: 'founder@example.com', password: 'beta-ready-9', tosAccepted: true, privacyAccepted: true, inviteCode: 'FOUNDER-E2E' } });
    await founder.post('/api/next/account-type', { data: { type: 'trader' } });
    check('the founder signs up with the shared code', r.status() === 201);
    const code = (await (await founder.post('/api/admin/invites', { data: { count: 1, label: 'e2e' } })).json()).codes[0];

    browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    const isNextShell = async () => (await page.locator('.next-theme').count()) > 0;

    // sign up from an invite link, in NEXT's look
    await page.goto(`${BASE}/signup?invite=${code}`);
    check('the invite sign-up page is in NEXT\'s look', await isNextShell());
    check('…opens with a "You\'re invited" welcome that explains the game', /You.re invited to NEXT/.test(await page.locator('#main-content').innerText()) && /No real money/.test(await page.locator('#main-content').innerText()));
    check('…without a redundant "Sign up free" button in the header', (await page.getByRole('link', { name: 'Sign up free' }).count()) === 0);
    check('…with the invite code filled in', (await page.inputValue('#auth-invite')) === code);
    await page.fill('#auth-name', 'Pat Player'); await page.fill('#auth-email', 'pat@example.com'); await page.fill('#auth-password', 'first-pass-123');
    for (const cb of await page.locator('form input[type=checkbox]').all()) await cb.check();
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(/\/next/, { timeout: 15000 });
    check('signing up lands the player in NEXT', /\/next/.test(page.url()));

    // Settings, as a player: NEXT's look, no dead "resend verification" button while email is off
    await page.goto(`${BASE}/settings`);
    check('Settings is in NEXT\'s look for a player', await isNextShell());
    check('…and offers no "Resend verification email" while email is off', (await page.getByText('Resend verification email').count()) === 0);
    const founderPage = await (await browser.newContext({ storageState: await founder.storageState() })).newPage();
    await founderPage.goto(`${BASE}/settings`);
    check('Settings keeps Scout\'s look for staff', (await founderPage.locator('.next-theme').count()) === 0);

    // log out; log in and forgot-password pages
    await ctx.clearCookies();
    await page.goto(`${BASE}/login`);
    check('the log-in page is in NEXT\'s look', await isNextShell());
    await page.goto(`${BASE}/forgot-password`);
    check('the forgot-password page is in NEXT\'s look', await isNextShell());
    await page.locator('input[type=email]').fill('pat@example.com'); await page.locator('button[type=submit]').click();
    await page.getByText(/isn't switched on/).waitFor({ timeout: 10000 }).catch(() => {});
    const msg = await page.locator('#main-content').innerText();
    check('with email off, it says reset emails aren\'t switched on (no false promise)', /isn't switched on/.test(msg) && !/on its way/.test(msg), msg.replace(/\s+/g, ' ').slice(0, 160));
    const other = await (await request.newContext({ baseURL: BASE })).post('/api/auth/forgot-password', { data: { email: 'nobody@example.com' } });
    check('…and gives the same answer for an address with no account', (await other.json()).message === (await (await (await request.newContext({ baseURL: BASE })).post('/api/auth/forgot-password', { data: { email: 'pat@example.com' } })).json()).message);

    // an admin's one-time reset link
    const users = await founderPage.goto(`${BASE}/admin/users`);
    check('Admin → Users loads', users.ok());
    const patId = Number(await founderPage.locator('tr', { hasText: 'pat@example.com' }).getAttribute('data-user-id'));
    founderPage.on('dialog', (d) => d.accept());
    await founderPage.locator('tr', { hasText: 'pat@example.com' }).getByRole('button', { name: 'Reset link' }).click();
    const linkBox = founderPage.getByLabel('Password-reset link for Pat Player');
    await linkBox.waitFor({ timeout: 10000 });
    const link = await linkBox.inputValue();
    check('an admin creates a reset link for the player', /\/reset-password\?token=/.test(link));
    const anonymous = await (await request.newContext({ baseURL: BASE })).post(`/api/admin/users/${patId}/reset-link`);
    check('…which nobody else can create', anonymous.status() === 403);
    await page.goto(link);
    check('the reset page is in NEXT\'s look', await isNextShell());
    const pw = page.locator('input[type=password]');
    for (let i = 0; i < await pw.count(); i++) await pw.nth(i).fill('second-pass-456');
    await page.locator('form button[type=submit]').click();
    await page.waitForTimeout(1500);
    const login = await (await request.newContext({ baseURL: BASE })).post('/api/auth/login', { data: { email: 'pat@example.com', password: 'second-pass-456' } });
    check('the player sets a new password with it and can log in', login.ok());
    const oldPw = await (await request.newContext({ baseURL: BASE })).post('/api/auth/login', { data: { email: 'pat@example.com', password: 'first-pass-123' } });
    check('…and the old password no longer works', !oldPw.ok());
    const token = new URL(link).searchParams.get('token');
    const reuse = await (await request.newContext({ baseURL: BASE })).post('/api/auth/reset-password', { data: { token, password: 'third-pass-789' } });
    check('the link stops working once used', !reuse.ok());
    const audit = await founderPage.goto(`${BASE}/admin/audit`);
    check('creating the link is recorded in the audit log (without the link)', audit.ok() && /reset link created/.test(await founderPage.content()) && !(await founderPage.content()).includes(token));

    // a small loss never reads "0%"
    const player = await request.newContext({ baseURL: BASE });
    r = await player.post('/api/auth/login', { data: { email: 'pat@example.com', password: 'second-pass-456' } });
    check('the player logs in with the new password', r.ok(), `HTTP ${r.status()}`);
    await player.post('/api/next/account-type', { data: { type: 'trader' } });   // they signed up through the page and haven't chosen yet
    r = await founder.post('/api/artists', { data: { name: 'Pct Artist', genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7,
      original_song_response: 7, brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 } });
    const artistId = (await r.json()).id;
    check('an artist is listed', r.ok() && artistId, `HTTP ${r.status()}`);
    r = await player.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'buy', credits_amount_cents: 25_000, idempotencyKey: 'pct-1' } });
    check('the player buys 250 Credits', r.ok(), `HTTP ${r.status()} ${(await r.text()).slice(0, 200)}`);
    const pctx = await browser.newContext({ storageState: await player.storageState(), viewport: { width: 390, height: 844 } });
    const pp = await pctx.newPage();
    const navLog = [];
    pp.on('framenavigated', (f) => { if (f === pp.mainFrame()) navLog.push(`${Date.now()} nav ${f.url()}`); });
    pp.on('request', (q) => { if (q.resourceType() === 'document' || q.headers()['rsc']) navLog.push(`${Date.now()} req ${q.method()} ${q.url()} rsc=${q.headers()['rsc'] ?? ''} ${q.headers()['next-router-state-tree'] ? 'tree' : ''}`); });
    pp.on('console', (m) => navLog.push(`${Date.now()} console ${m.type()} ${m.text().slice(0, 200)}`));
    await pp.goto(`${BASE}/next/portfolio`);
    await pp.getByRole('heading', { name: 'Your Portfolio' }).waitFor({ timeout: 20000 });   // the page streams in after a placeholder
    const rawPortfolio = (await (await player.get('/next/portfolio')).text()).replace(/<head[\s\S]*?<\/head>/, '').replace(/<script[\s\S]*?<\/script>/g, '');   // the visible page only
    check("Portfolio's loading placeholder isn't Discover's (no Discover headline while it loads)", rawPortfolio.includes('Your Portfolio') && !rawPortfolio.includes('Prove you found them first'));
    const text = await pp.locator('#main-content').innerText();
    const totalReturn = (text.match(/Total return\s+(\S+)/i) || [])[1];
    if (!totalReturn && process.env.E2E_DEBUG_DIR) {
      await pp.screenshot({ path: `${process.env.E2E_DEBUG_DIR}/portfolio-fail.png`, fullPage: true });
      require('fs').writeFileSync(`${process.env.E2E_DEBUG_DIR}/portfolio-fail.html`, await pp.content());
      require('fs').writeFileSync(`${process.env.E2E_DEBUG_DIR}/portfolio-nav.log`, navLog.join('\n'));
    }
    check('after a first purchase, Total return shows the fee as a small loss, not "0%"', totalReturn && totalReturn !== '0%' && totalReturn.startsWith('-'), `${totalReturn} | ${pp.url()} | ${text.replace(/\s+/g, ' ').slice(0, 400)}`);
    check('with one holding, the portfolio shows "Your position", not best and worst', /Your position/i.test(text) && !/Worst performer/i.test(text));
    // Admin → NEXT roster: hide an artist; it's gone for everyone except a holder, who can still sell
    await founderPage.goto(`${BASE}/admin/next-roster`);
    await founderPage.getByRole('checkbox', { name: /^Pct Artist/ }).check();
    await founderPage.getByRole('button', { name: /^Hide 1 from NEXT/ }).click();
    await founderPage.getByText(/Hidden: 1 artist/).waitFor({ timeout: 10000 }).catch(() => {});
    check('an admin hides an artist from Admin → NEXT roster', /Hidden: 1 artist/.test(await founderPage.locator('body').innerText()));
    check('…it leaves Discover', !(await fetch(`${BASE}/next`).then((x) => x.text())).includes('Pct Artist'));
    const gone = await fetch(`${BASE}/next/artists/${artistId}`);
    const goneText = await gone.text();
    check('…its page is gone for anyone who doesn\'t hold it', gone.status === 404 || (!goneText.includes('trade-panel') && /could not be found|not found/i.test(goneText)), `HTTP ${gone.status}`);
    await pp.goto(`${BASE}/next/artists/${artistId}`);
    check('…a holder still sees it, with a note that they can still sell', /no longer listed on NEXT/.test(await pp.locator('#trade-panel').innerText()));
    r = await player.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'buy', credits_amount_cents: 10_000, idempotencyKey: 'pct-2' } });
    check('…buying is refused', !r.ok());
    r = await player.post(`/api/next/artists/${artistId}/trade`, { data: { type: 'sell', credits_amount_cents: 999_999_999_999, idempotencyKey: 'pct-3' } });
    check('…and the holder sells out', r.ok());
    await founderPage.getByRole('checkbox', { name: /^Pct Artist/ }).check();
    await founderPage.getByRole('button', { name: /^Relist 1/ }).click();
    await founderPage.getByText(/Relisted: 1 artist/).waitFor({ timeout: 10000 }).catch(() => {});
    check('relisting brings it back to Discover', (await fetch(`${BASE}/next`).then((x) => x.text())).includes('Pct Artist'));
    r = await founder.post('/api/admin/market/reconcile');
    check('the books still balance', (await r.json()).ok === true);

    // beta housekeeping: out of search results, installable, a contact route on the legal pages
    const home = await fetch(`${BASE}/next`).then((x) => x.text());
    check('pages carry a "noindex" tag during the beta', /<meta name="robots" content="noindex, nofollow"/.test(home));
    const robots = await fetch(`${BASE}/robots.txt`);
    const robotsText = robots.ok ? await robots.text() : '';
    check('robots.txt exists and still lets link-preview crawlers fetch pages and preview images', /Allow: \/\n/.test(robotsText) && /Allow: \/api\/share-card/.test(robotsText) && /Allow: \/api\/next\/proof\//.test(robotsText));
    const card = await fetch(`${BASE}/api/share-card?v=invite`);
    check('the share preview image renders (1200×630 PNG)', card.ok && card.headers.get('content-type') === 'image/png');
    check('every page carries a share preview (title and image)', /<meta property="og:image" content="[^"]*\/api\/share-card/.test(home) && /<meta name="twitter:card" content="summary_large_image"/.test(home));
    const inviteHtml = await fetch(`${BASE}/signup?invite=${code}`).then((x) => x.text());
    check('an invite link previews as an invitation', /<meta property="og:title" content="You&#x27;re invited to NEXT"/.test(inviteHtml) && /share-card\?v=invite/.test(inviteHtml));
    const usedHtml = await fetch(`${BASE}/signup?invite=${code}`).then((x) => x.text());
    check('a used invite says so before the form is filled', /already been used/.test(usedHtml));
    const manifest = await fetch(`${BASE}/manifest.webmanifest`);
    const mj = manifest.ok ? await manifest.json() : {};
    check('the home-screen manifest names NEXT and its icons load', mj.short_name === 'NEXT' && (await fetch(`${BASE}${mj.icons?.[0]?.src}`)).ok);
    for (const path of ['/privacy', '/terms']) {
      await page.goto(BASE + path);
      check(`${path} is in NEXT's look with a contact section`, await isNextShell() && (await page.locator('#contact').count()) === 1
        && /Support page/.test(await page.locator('#contact').innerText()));
    }
    check('the footer has a Help & support link', (await page.locator('footer a[href="/support"]').count()) === 1);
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
