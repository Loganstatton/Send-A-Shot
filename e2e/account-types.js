// Account types end to end (lib/account-types.ts): a new player must choose Trader, Artist or Scout before
// anything else; the choice is locked; Artists and Scouts apply, wait (browse-only), get approved or turned down
// by an admin; they never trade; a turned-down applicant can become a Trader once; profiles show the type.
// Run: node e2e/run-all.js account-types
const { spawn, execFileSync } = require('child_process');
const { chromium, request } = require('playwright');
const { ROOT, DEV_DB } = require('./env');

const PORT = 3127;
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `e2e_account_types_${Date.now()}`;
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
    await founder.post('/api/auth/signup', { data: { name: 'Founder', email: 'founder@example.com', password: 'acct-types-99', tosAccepted: true, privacyAccepted: true } });
    await founder.post('/api/next/onboarding/complete');
    for (const name of ['Juno Marrow', 'Kito Vale']) {
      await founder.post('/api/artists', { data: { name, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7, original_song_response: 7, brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 } });
    }
    const junoId = Number(sql(`SELECT id FROM artists WHERE name = 'Juno Marrow'`));
    const kitoId = Number(sql(`SELECT id FROM artists WHERE name = 'Kito Vale'`));

    browser = await chromium.launch();
    const errors = [];
    const newPlayer = async (name, email) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(String(e)));
      const r = await ctx.request.post(`${BASE}/api/auth/signup`, { data: { name, email, password: 'acct-types-99', tosAccepted: true, privacyAccepted: true } });
      return { ctx, page, api: ctx.request, id: (await r.json()).id };
    };
    const buy = (api, id, key) => api.post(`${BASE}/api/next/artists/${id}/trade`, { data: { type: 'buy', credits_amount_cents: 10_000, idempotencyKey: key } });

    // --- the chooser: first thing a new player sees; can't be skipped; Trader is final -------------------------
    const tara = await newPlayer('Tara Trader', 'tara@example.com');
    await tara.page.goto(`${BASE}/next`, { waitUntil: 'networkidle' });
    const chooser = tara.page.getByTestId('account-type-chooser');
    check('a new player is asked "How will you use NEXT?" first', await chooser.isVisible() && /How will you use NEXT\?/.test(await chooser.innerText()));
    const optionCounts = [];
    for (const t of ['Trader', 'Artist', 'Scout']) optionCounts.push(await chooser.getByRole('button', { name: new RegExp(`^${t}`) }).count());
    check('…with Trader, Artist and Scout, and says the choice is permanent', optionCounts.every((n) => n === 1) && /permanent/.test(await chooser.innerText()), optionCounts.join(','));
    check('…and it can\'t be skipped', (await chooser.getByRole('button', { name: /skip/i }).count()) === 0);
    check('…and the trading walkthrough waits until a choice is made', (await tara.page.getByRole('dialog', { name: /starting balance/ }).count()) === 0);
    check('nobody can buy before choosing', (await buy(tara.api, junoId, 't0')).status() === 400);
    await chooser.getByRole('button', { name: /^Trader/ }).click();
    check('choosing Trader asks to confirm it\'s final', /can’t become an Artist or a Scout later/.test(await chooser.innerText()));
    await chooser.getByRole('button', { name: 'Yes, I’m a Trader' }).click();
    await tara.page.getByRole('dialog', { name: /starting balance/ }).waitFor({ timeout: 15000 });
    check('…then the trading walkthrough starts', true);
    check('a Trader can buy', (await buy(tara.api, junoId, 't1')).status() === 200);
    let r = await tara.api.post(`${BASE}/api/next/account-type`, { data: { type: 'scout', application: {} } });
    check('a Trader can\'t switch to Scout', r.status() === 409);
    r = await tara.api.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
    check('…or "choose" again', r.status() === 409);

    // --- an Artist applies through the form, claiming their NEXT profile ---------------------------------------
    const ari = await newPlayer('Juno Marrow (real)', 'juno@example.com');
    await ari.page.goto(`${BASE}/next`, { waitUntil: 'networkidle' });
    const c2 = ari.page.getByTestId('account-type-chooser');
    await c2.getByRole('button', { name: /^Artist/ }).click();
    await c2.getByLabel('Artist name').fill('Juno Marrow');
    await c2.getByLabel(/Already on NEXT/).selectOption(String(junoId));
    await c2.getByLabel('Genre').fill('Pop');
    await c2.getByLabel('Link 1').fill('instagram.com/junomarrow');
    await c2.getByLabel(/Short bio/).fill('Songs about rain and night buses.');
    await c2.getByLabel(/not generated by AI/).check();
    await c2.getByRole('button', { name: 'Send application' }).click();
    check('the form needs the Artist Terms accepted', (await c2.getByTestId('verification-code').count()) === 0
      && sql(`SELECT COUNT(*) FROM account_applications WHERE user_id = ${ari.id}`) === '0');
    await c2.getByLabel(/Artist Terms/).check();
    await c2.getByRole('button', { name: 'Send application' }).click();
    await c2.getByTestId('verification-code').waitFor({ timeout: 15000 });
    const artistCode = await c2.getByTestId('verification-code-value').innerText();
    check('an Artist applies through the form', sql(`SELECT kind || ':' || status FROM account_applications WHERE user_id = ${ari.id}`) === 'artist:pending');
    check('…and gets a code to put in their bio, stored with the Artist Terms version they accepted', /^NEXT-[A-Z2-9]{6}$/.test(artistCode)
      && sql(`SELECT verification_code || ' ' || (artist_terms_version IS NOT NULL) FROM account_applications WHERE user_id = ${ari.id}`) === `${artistCode} true`);
    await c2.getByRole('button', { name: 'Start browsing' }).click();
    await ari.page.waitForLoadState('networkidle');
    const banner = ari.page.getByTestId('account-status-banner');
    await banner.waitFor({ timeout: 15000 });
    check('a pending applicant can browse, with a banner saying it\'s under review', /Artist application is being reviewed/.test(await banner.innerText()) && (await ari.page.getByTestId('account-type-chooser').count()) === 0);
    check('…which keeps showing their bio code', (await banner.innerText()).includes(artistCode));
    check('…and the trading walkthrough never appears for them', (await ari.page.getByRole('dialog').count()) === 0);
    check('a pending Artist can\'t buy', (await buy(ari.api, kitoId, 'a1')).status() === 400);
    await ari.page.goto(`${BASE}/next/artists/${kitoId}`, { waitUntil: 'networkidle' });
    check('…and the artist page shows no trade form, just why', (await ari.page.getByTestId('no-trade-panel').count()) === 1 && (await ari.page.getByRole('button', { name: 'Review purchase' }).count()) === 0);
    r = await ari.api.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
    check('a pending applicant can\'t jump to Trader', r.status() === 409);

    // --- a Scout applies (API), is turned down, becomes a Trader ------------------------------------------------
    const sam = await newPlayer('Sam Scout', 'sam@example.com');
    const scoutApp = { genres: ['Pop'], why: 'I run a playlist of unsigned artists with 4,000 followers and book a monthly showcase.',
      picks: [{ name: 'A One', link: 'youtube.com/@aone' }, { name: 'B Two', link: 'soundcloud.com/btwo' }, { name: 'C Three', link: 'https://open.spotify.com/artist/c3' }] };
    r = await sam.api.post(`${BASE}/api/next/account-type`, { data: { type: 'scout', application: { ...scoutApp, picks: scoutApp.picks.slice(0, 2) } } });
    check('a Scout application needs three picks', r.status() === 400);
    r = await sam.api.post(`${BASE}/api/next/account-type`, { data: { type: 'scout', application: scoutApp } });
    check('a Scout applies', r.status() === 201);

    // --- the admin reviews ---------------------------------------------------------------------------------------
    const admin = await (await browser.newContext({ storageState: await founder.storageState(), viewport: { width: 1280, height: 1000 } })).newPage();
    admin.on('pageerror', (e) => errors.push(String(e)));
    await admin.goto(`${BASE}/admin/applications`, { waitUntil: 'networkidle' });
    const body = await admin.locator('main').innerText();
    check('the admin sees both applications, with the Artist\'s bio code', body.includes('Juno Marrow') && body.includes('Sam Scout') && body.includes(artistCode));
    const artistAppId = sql(`SELECT id FROM account_applications WHERE user_id = ${ari.id}`);
    const scoutAppId = sql(`SELECT id FROM account_applications WHERE user_id = ${sam.id}`);
    const artistCard = admin.getByTestId(`application-${artistAppId}`);
    check('…pre-set to hand the Artist the profile they picked', (await artistCard.locator('select').inputValue()) === String(junoId));
    check('…and Approve waits until the reviewer has seen the code', await artistCard.getByRole('button', { name: 'Approve' }).isDisabled());
    await artistCard.getByLabel(/I saw/).check();
    await artistCard.getByRole('button', { name: 'Approve' }).click();
    await artistCard.waitFor({ state: 'detached', timeout: 15000 });
    check('approving the Artist hands them their profile', sql(`SELECT claimed_by_user_id FROM artists WHERE id = ${junoId}`) === String(ari.id));
    const scoutCard = admin.getByTestId(`application-${scoutAppId}`);
    await scoutCard.getByLabel(/Note to the player/).fill('Tell us more about your showcase next time.');
    admin.once('dialog', (d) => d.accept());
    await scoutCard.getByRole('button', { name: 'Turn down' }).click();
    await scoutCard.waitFor({ state: 'detached', timeout: 15000 });
    check('turning down the Scout is recorded', sql(`SELECT status FROM account_applications WHERE id = ${scoutAppId}`) === 'rejected');
    check('both decisions are in the audit log', Number(sql(`SELECT COUNT(*) FROM admin_audit_log WHERE action LIKE 'account_application_%'`)) === 2);

    // --- approved Artist: still can't trade; profile shows who they are ----------------------------------------
    check('an approved Artist still can\'t buy', (await buy(ari.api, kitoId, 'a2')).status() === 400);
    await ari.page.goto(`${BASE}/next`, { waitUntil: 'networkidle' });
    check('…and the pending banner is gone', (await ari.page.getByTestId('account-status-banner').count()) === 0);
    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto(`${BASE}/next/profile/${ari.id}`, { waitUntil: 'networkidle' });
    check('the Artist\'s profile link goes to their NEXT page (profile and stock are one page)', new URL(visitor.url()).pathname === `/next/artists/${junoId}`, visitor.url());
    const prof = await (await fetch(`${BASE}/next/artists/${junoId}`)).text();
    check('…which shows them as a verified artist, with their posts', prof.includes('data-testid="verified-artist"') && prof.includes('data-testid="artist-posts"'));
    check('…but never their bio code or a portfolio', !prof.includes(artistCode) && !prof.includes('Portfolio return'));
    const lb = await (await fetch(`${BASE}/next/leaderboard`)).text();
    check('Artists aren\'t ranked against Traders on the leaderboard', lb.includes('Tara Trader') && !lb.includes('Juno Marrow (real)'));

    // --- turned-down Scout: banner with the note, one choice to become a Trader --------------------------------
    await sam.page.goto(`${BASE}/next`, { waitUntil: 'networkidle' });
    const sb = sam.page.getByTestId('account-status-banner');
    check('the turned-down Scout sees why, and the Trader option', /wasn’t approved/.test(await sb.innerText()) && (await sb.innerText()).includes('Tell us more about your showcase'));
    check('…and still can\'t buy', (await buy(sam.api, kitoId, 's1')).status() === 400);
    await sb.getByRole('button', { name: 'Become a Trader' }).click();
    await sb.getByRole('button', { name: 'Yes' }).click();
    await sam.page.getByRole('dialog', { name: /starting balance/ }).waitFor({ timeout: 15000 });
    check('becoming a Trader starts the trading walkthrough', true);
    check('…and now they can buy', (await buy(sam.api, kitoId, 's2')).status() === 200);
    r = await sam.api.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
    check('…and that choice is locked too', r.status() === 409);

    // --- only an admin can change a type, and it's logged ------------------------------------------------------
    r = await tara.api.patch(`${BASE}/api/admin/users/${tara.id}/account-type`, { data: { type: 'scout', status: 'approved' } });
    check('a player can\'t change their own type through the admin route', r.status() === 403);
    await admin.goto(`${BASE}/admin/users`, { waitUntil: 'networkidle' });
    admin.once('dialog', (d) => d.accept());
    await admin.locator(`tr[data-user-id="${tara.id}"]`).getByLabel(/Account type for/).selectOption('scout:approved');
    for (let i = 0; i < 20 && sql(`SELECT account_type FROM users WHERE id = ${tara.id}`) !== 'scout'; i++) await admin.waitForTimeout(250);
    check('an admin can fix a type from the Users page', sql(`SELECT account_type || ':' || account_status FROM users WHERE id = ${tara.id}`) === 'scout:approved');
    check('…and the change is logged with before and after', sql(`SELECT detail FROM admin_audit_log WHERE action = 'account_type_changed' AND target_id = '${tara.id}'`) === 'trader → scout');
    r = await tara.api.post(`${BASE}/api/next/artists/${junoId}/trade`, { data: { type: 'sell', credits_amount_cents: 999999999, idempotencyKey: 't-sell' } });
    check('a Trader turned Scout can still sell what they held', r.status() === 200);
    check('…but not buy', (await buy(tara.api, junoId, 't2')).status() === 400);

    // --- staff can't buy (except the owner); only the owner edits Credits ------------------------------------
    const staffer = await newPlayer('Stan Staff', 'stan@example.com');
    await staffer.api.post(`${BASE}/api/next/account-type`, { data: { type: 'trader' } });
    sql(`UPDATE users SET role = 'internal' WHERE id = ${staffer.id}`);
    r = await buy(staffer.api, kitoId, 'staff-1');
    check('a staff account can\'t buy', r.status() === 400 && /Staff accounts/.test(await r.text()));
    check('…while the owner can', (await founder.post(`/api/next/artists/${kitoId}/trade`, { data: { type: 'buy', credits_amount_cents: 10_000, idempotencyKey: 'owner-1' } })).status() === 200);
    await admin.goto(`${BASE}/admin/users`, { waitUntil: 'networkidle' });
    const samRow = admin.locator(`tr[data-user-id="${sam.id}"]`);
    const answers = ['12,345.67', 'Beta tester bonus'];
    const onDialog = (d) => d.accept(answers.shift());
    admin.on('dialog', onDialog);
    await samRow.getByRole('button', { name: /Edit Credits/ }).click();
    for (let i = 0; i < 20 && !(await samRow.getByTestId('user-credits').innerText()).includes('12,345.67'); i++) await admin.waitForTimeout(250);
    admin.off('dialog', onDialog);
    check('the owner sets a player\'s Credits from the Users page', sql(`SELECT next_credits_cents FROM users WHERE id = ${sam.id}`) === '1234567');
    check('…and it\'s in the audit log with before, after and reason', /→ 12,345.67 Credits: Beta tester bonus/.test(sql(`SELECT detail FROM admin_audit_log WHERE action = 'credits_changed' AND target_id = '${sam.id}'`)));
    const recon = await founder.post('/api/admin/market/reconcile');
    check('…and the market books still reconcile', recon.status() === 200, `HTTP ${recon.status()}`);
    sql(`UPDATE users SET role = 'admin' WHERE id = ${staffer.id}`);
    r = await staffer.api.patch(`${BASE}/api/admin/users/${sam.id}/credits`, { data: { credits: 999999, reason: 'not the owner' } });
    check('another admin can\'t change Credits', r.status() === 403 && sql(`SELECT next_credits_cents FROM users WHERE id = ${sam.id}`) === '1234567');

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
