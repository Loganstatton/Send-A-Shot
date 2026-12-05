// App Review guideline 1.2 end to end: the public Support page works signed out and reaches the admin; the content
// filter refuses slurs in a name, bio and post; an admin suspends a player (signed out at once, can't sign in, profile
// gone) and unsuspends them; the Terms carry the zero-tolerance rules; no "beta" labels are left on player pages.
// Run: node e2e/run-all.js app-store
const { spawn, execFileSync } = require('child_process');
const { chromium, request } = require('playwright');
const { ROOT, DEV_DB } = require('./env');

const PORT = 3131;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `e2e_appstore_${Date.now()}`;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sql = (q) => execFileSync('psql', [DEV_DB, '-qAt', '-c', `SET search_path=${SCHEMA}; ${q}`], { encoding: 'utf8' }).trim();
const PW = 'appstore-pass-9';
const gone = async (page) => (await page.getByRole('heading', { name: 'Page not found' }).count()) > 0;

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
    await founder.post('/api/auth/signup', { data: { name: 'Founder', email: 'founder@example.com', password: PW, tosAccepted: true, privacyAccepted: true } });
    await founder.post('/api/next/onboarding/complete');
    browser = await chromium.launch();
    const errors = [];

    // --- Support, signed out ------------------------------------------------------------------------------------
    const anonCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const anon = await anonCtx.newPage();
    anon.on('pageerror', (e) => errors.push(String(e)));
    let res = await anon.goto(`${BASE}/next`, { waitUntil: 'networkidle' });
    check('NEXT pages have one main landmark', (await anon.locator('main').count()) === 1);
    check('the footer links to Help & support', (await anon.locator('footer a[href="/support"]').count()) === 1);
    // Discover with no artists yet points artists to join, and invites them
    const empty = anon.getByTestId('discover-empty');
    check('an empty Discover invites artists to join', (await empty.count()) === 1 && (await empty.getByRole('link', { name: 'Join as an artist' }).count()) === 1
      && (await empty.getByTestId('invite-artist').count()) === 1);
    check('the footer links to For artists', (await anon.locator('footer a[href="/next/for-artists"]').count()) === 1);
    await empty.getByRole('link', { name: 'Join as an artist' }).click();
    await anon.waitForURL('**/next/for-artists');
    await anon.getByRole('heading', { name: 'Put your music on NEXT' }).waitFor({ timeout: 15000 });   // after NEXT's loading screen
    const faHeading = await anon.getByRole('heading', { name: 'Put your music on NEXT' }).isVisible();
    const faCode = /NEXT-7K2QF9/.test(await anon.locator('#main-content').innerText());
    const faMains = await anon.locator('main').count();
    check('/next/for-artists explains how to join', faHeading && faCode && faMains === 1, JSON.stringify({ faHeading, faCode, faMains }));
    await anon.getByTestId('join-as-artist').click();
    await anon.waitForURL(/\/signup\?next=/);
    await anon.locator('#auth-name').fill('Mira Lane');
    await anon.locator('#auth-email').fill('mira@example.com');
    await anon.locator('#auth-password').fill(PW);
    await anon.locator('input[type="checkbox"]').first().check();
    await anon.locator('form button[type="submit"]').click();
    await anon.waitForURL(/join=artist/, { timeout: 15000 });
    await anon.locator('#artist-stage-name').waitFor({ timeout: 10000 });
    check('signing up from there opens straight on the Artist form', await anon.locator('#artist-stage-name').isVisible());
    await anonCtx.clearCookies();
    res = await anon.goto(`${BASE}/support`, { waitUntil: 'networkidle' });
    check('/support opens signed out', res.status() === 200 && (await anon.getByRole('heading', { name: 'Help & support' }).isVisible()));
    await anon.getByText('How do I report or block someone?').click();
    check('/support has NEXT’s header only, and one main landmark', (await anon.locator('main').count()) === 1 && (await anon.getByRole('link', { name: 'Sign up', exact: true }).count()) === 0);
    check('…with answers, e.g. how to report and block', await anon.getByText('We review every report within 24 hours').isVisible());
    await anon.getByLabel('Your name').fill('Jordan');
    await anon.getByLabel('Email we can reply to').fill('jordan@example.com');
    await anon.getByLabel(/What.s it about/).selectOption('account');
    await anon.getByLabel('Message').fill('I can’t sign in after changing phones.');
    await anon.getByRole('button', { name: 'Send message' }).click();
    await anon.getByTestId('support-sent').waitFor({ timeout: 10000 });
    check('a signed-out visitor can send a message', sql("SELECT COUNT(*) FROM support_requests WHERE email = 'jordan@example.com' AND user_id IS NULL") === '1');

    // --- the admin sees it ---------------------------------------------------------------------------------------
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const admin = await adminCtx.newPage();
    admin.on('pageerror', (e) => errors.push(String(e)));
    await adminCtx.request.post(`${BASE}/api/auth/login`, { data: { email: 'founder@example.com', password: PW } });
    await admin.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    const tile = admin.getByTestId('needs-you-tile').filter({ hasText: 'Support' });
    check('Today shows 1 Support message waiting', (await tile.innerText()).trim().startsWith('1'), (await tile.innerText()).replace(/\s+/g, ' '));
    await tile.click();
    await admin.waitForURL('**/admin/support');
    const reqId = sql("SELECT id FROM support_requests WHERE email = 'jordan@example.com'");
    check('…and Admin → Support lists it', (await admin.getByTestId(`support-${reqId}`).innerText()).includes('I can’t sign in after changing phones.'));
    await admin.getByTestId(`support-${reqId}`).getByRole('button', { name: 'Mark answered' }).click();
    await admin.getByTestId(`support-${reqId}`).getByRole('button', { name: 'Reopen' }).waitFor();
    check('…and marks it answered', sql(`SELECT handled_at IS NOT NULL FROM support_requests WHERE id = ${reqId}`) === 't');

    // --- the content filter --------------------------------------------------------------------------------------
    const slurName = await (await request.newContext({ baseURL: BASE })).post('/api/auth/signup', { data: { name: 'f4gg0t', email: 'x1@example.com', password: PW, tosAccepted: true, privacyAccepted: true } });
    check('a slur as a name is refused at sign-up', slurName.status() === 400 && /isn’t allowed/.test((await slurName.json()).error));
    const pCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await pCtx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    const signup = await pCtx.request.post(`${BASE}/api/auth/signup`, { data: { name: 'Riley Stone', email: 'riley@example.com', password: PW, tosAccepted: true, privacyAccepted: true } });
    const rileyId = (await signup.json()).id;
    await pCtx.request.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
    await pCtx.request.post(`${BASE}/api/next/onboarding/complete`);
    res = await pCtx.request.patch(`${BASE}/api/account/bio`, { data: { bio: 'everyone else should k y s' } });
    check('harassment in a bio is refused, spaced out or not', res.status() === 400 && /Your bio/.test((await res.json()).error));
    res = await pCtx.request.post(`${BASE}/api/next/profile-posts`, { data: { body: 'what a r3tard' } });
    check('…and in a post', res.status() === 400, String(res.status()));
    res = await pCtx.request.post(`${BASE}/api/next/profile-posts`, { data: { body: 'This track is damn fire, called it early' } });
    check('ordinary posts (swearing included) go through', res.status() === 201, `${res.status()} ${await res.text()}`);

    // --- suspending -----------------------------------------------------------------------------------------------
    await admin.goto(`${BASE}/admin/users`, { waitUntil: 'networkidle' });
    admin.once('dialog', (d) => d.accept('Harassing other players'));
    await admin.getByTestId(`suspend-${rileyId}`).click();
    await admin.getByTestId(`suspend-${rileyId}`).filter({ hasText: 'Unsuspend' }).waitFor({ timeout: 10000 });
    check('an admin suspends from Admin → Users, with a reason', sql(`SELECT suspended_reason FROM users WHERE id = ${rileyId}`) === 'Harassing other players');
    res = await pCtx.request.patch(`${BASE}/api/account/bio`, { data: { bio: 'still here?' } });
    check('the suspended player is signed out at once', res.status() === 401);
    await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    await p.locator('#auth-email').fill('riley@example.com');
    await p.locator('#auth-password').fill(PW);
    await p.locator('form button[type="submit"]').click();
    const loginAlert = p.locator('[role="alert"]').filter({ hasText: /\S/ });
    await loginAlert.waitFor({ timeout: 10000 });
    const alertText = await loginAlert.innerText();
    check('…and can’t sign back in, with a way to appeal', /suspended/.test(alertText), alertText);
    await anon.goto(`${BASE}/next/profile/${rileyId}`, { waitUntil: 'networkidle' });
    check('…and their profile is gone for everyone', await gone(anon));
    const wrong = await (await request.newContext({ baseURL: BASE })).post('/api/auth/login', { data: { email: 'riley@example.com', password: 'wrong-password-1' } });
    check('a wrong password still just says "Invalid" (suspension isn’t revealed)', wrong.status() === 401);

    await admin.reload({ waitUntil: 'networkidle' });
    admin.once('dialog', (d) => d.accept());
    await admin.getByTestId(`suspend-${rileyId}`).click();
    await admin.getByTestId(`suspend-${rileyId}`).filter({ hasText: 'Suspend account' }).waitFor({ timeout: 10000 });
    await anon.goto(`${BASE}/next/profile/${rileyId}`, { waitUntil: 'networkidle' });
    check('Unsuspend brings the profile back', !(await gone(anon)));
    const login = await (await request.newContext({ baseURL: BASE })).post('/api/auth/login', { data: { email: 'riley@example.com', password: PW } });
    check('…and they can sign in again', login.ok());
    check('both changes are in the audit log', sql(`SELECT COUNT(*) FROM admin_audit_log WHERE target_id = '${rileyId}' AND action IN ('user_suspended','user_unsuspended')`) === '2');

    // --- retiring an artist who didn't sign up ------------------------------------------------------------------------
    const mkArtist = async (name) => (await (await founder.post('/api/artists', { data: { name, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7,
      original_song_response: 7, brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 } })).json()).id;
    const scanned = await mkArtist('Scanned Sky');
    const riley = await request.newContext({ baseURL: BASE });
    await riley.post('/api/auth/login', { data: { email: 'riley@example.com', password: PW } });
    sql(`UPDATE users SET email_verified_at = now()::text WHERE id = ${rileyId}`);
    res = await riley.post(`/api/next/artists/${scanned}/trade`, { data: { type: 'buy', credits_amount_cents: 25_000, idempotencyKey: 'as-buy-1' } });
    check('a player backs a scanned artist', res.ok(), `${res.status()} ${await res.text()}`);
    const balanceBefore = Number(sql(`SELECT next_credits_cents FROM users WHERE id = ${rileyId}`));
    await admin.goto(`${BASE}/admin/next-roster`, { waitUntil: 'networkidle' });
    const panel = admin.getByTestId('retire-artists');
    await panel.getByText('Scanned Sky').waitFor({ timeout: 10000 });
    check('Admin → NEXT roster lists the artists who didn’t sign up, with what holders get back', (await panel.innerText()).includes('Scanned Sky'));
    admin.once('dialog', (d) => d.accept('Only artists who sign up themselves are listed on NEXT'));
    await panel.getByRole('button', { name: /^Retire \d+ selected/ }).click();
    await panel.getByRole('status').waitFor({ timeout: 20000 });
    const status = await panel.getByRole('status').innerText();
    check('…retiring pays holders and the books stay balanced', /Retired 1 of 1/.test(status) && /balanced/.test(status), status);
    const balanceAfter = Number(sql(`SELECT next_credits_cents FROM users WHERE id = ${rileyId}`));
    check('…the holder gets their position’s value back', balanceAfter > balanceBefore && sql(`SELECT COUNT(*) FROM next_holdings WHERE artist_id = ${scanned}`) === '0', `${balanceBefore} → ${balanceAfter}`);
    await anon.goto(`${BASE}/next/artists/${scanned}`, { waitUntil: 'networkidle' });
    check('…the artist is gone from NEXT', await gone(anon));
    const notes = await (await riley.get('/next/notifications')).text();
    check('…the holder is told', notes.includes('Scanned Sky has left NEXT'));
    check('…and keeps their Founding Believer card', sql(`SELECT COUNT(*) FROM next_founding_believers WHERE artist_id = ${scanned} AND user_id = ${rileyId}`) === '1');
    const rcard = await riley.get(`/next/artists/${scanned}/founding-believer`);
    check('…which still opens', rcard.status() === 200);
    await panel.getByTestId('signup-only').click();
    await admin.waitForFunction(() => document.querySelector('[data-testid="signup-only"]')?.checked === true, null, { timeout: 10000 });
    const later = await mkArtist('Scanned Later');
    await anon.goto(`${BASE}/next/artists/${later}`, { waitUntil: 'networkidle' });
    check('with “Only artists who join NEXT” on, a Scout-added artist stays off NEXT', (await gone(anon)) && sql(`SELECT stage FROM artists WHERE id = ${later}`) !== 'passed');

    // --- terms and wording -----------------------------------------------------------------------------------------
    await anon.goto(`${BASE}/terms`, { waitUntil: 'networkidle' });
    const terms = await anon.locator('body').innerText();
    check('the Terms say zero tolerance, how to report and block, and 24-hour action', /zero tolerance for objectionable content and abusive users/i.test(terms) && /within 24 hours/.test(terms) && /block/.test(terms));
    const pages = ['/terms', '/privacy', '/support', '/signup?invite=ABCD-1234', '/next', '/login'];
    const withBeta = [];
    for (const path of pages) { await anon.goto(`${BASE}${path}`, { waitUntil: 'networkidle' }); if (/\bbeta\b/i.test(await anon.locator('body').innerText())) withBeta.push(path); }
    check('no "beta" left on player pages', withBeta.length === 0, withBeta.join(', '));
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check('suite ran without crashing', false, String(e && e.stack || e).slice(0, 400));
    console.log(log.slice(-2000));
  } finally {
    if (browser) await browser.close();
    try { process.kill(-server.pid); } catch {}
    try { execFileSync('psql', [DEV_DB, '-qAt', '-c', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`]); } catch {}
    const passed = results.filter(Boolean).length;
    console.log(`${passed}/${results.length} passed`);
    process.exit(passed === results.length ? 0 : 1);
  }
})();
