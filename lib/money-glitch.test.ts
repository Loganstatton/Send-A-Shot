import { describe, expect, it } from 'vitest';

// Money-glitch hunt: every way we could think of for a player to end up with more Credits than the market
// paid them. Each test tries an attack and then checks that nobody gained and that reconcileMarket — which
// proves players + reserves + fees + retired = Credits issued — still passes.

const {
  createArtist, createUser, db, deleteUser, executeTrade, executeTradeRequest, getHolding, getUserById,
} = await import('./db');
const { haltArtistTrading, resumeArtistTrading, reconcileMarket } = await import('./market-ledger');
const { NEXT_STARTING_CREDITS_CENTS, SELL_ALL_SENTINEL_CENTS, exitValueCents } = await import('./next-market');

let seq = 0;
async function makeUser(label: string) {
  seq++;
  // Verified, so the new-account buy limit doesn't get in the way of the attack being tested.
  const u = await createUser({ name: `${label} ${seq}`, email: `glitch-${label.toLowerCase()}-${seq}@example.com`, password_hash: 'hash' });
  await db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(new Date().toISOString(), u.id);
  return u;
}
async function makeArtist(label: string) {
  seq++;
  return createArtist({
    name: `${label} ${seq}`, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7, original_song_response: 7,
    brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7,
  });
}
const balance = async (id: number) => (await getUserById(id))!.next_credits_cents;
async function expectBooksBalance() {
  const r = await reconcileMarket();
  expect(r.issues).toEqual([]);
  expect(r.ok).toBe(true);
}

describe('Money glitches — rounding', () => {
  it('selling a position one Credit at a time never pays more than selling it in one go', async () => {
    const artist = await makeArtist('Slicer');
    const a = await makeUser('SliceSeller');
    const b = await makeUser('WholeSeller');
    // Identical positions bought at the same price: a buys, sells out, then b buys the same amount at that price.
    expect((await executeTrade(a.id, artist.id, 'buy', 50_000)).ok).toBe(true);
    const start = await balance(a.id);
    let sells = 0;
    while ((await getHolding(a.id, artist.id)) && sells < 1_000) {
      const r = await executeTrade(a.id, artist.id, 'sell', 100);
      expect(r.ok).toBe(true);
      sells++;
    }
    const slicedProceeds = (await balance(a.id)) - start;
    expect((await executeTrade(b.id, artist.id, 'buy', 50_000)).ok).toBe(true);
    const bStart = await balance(b.id);
    expect((await executeTrade(b.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS)).ok).toBe(true);
    const wholeProceeds = (await balance(b.id)) - bStart;
    expect(sells).toBeGreaterThan(100);
    expect(slicedProceeds).toBeLessThanOrEqual(wholeProceeds);
    // ...and neither got back more than they put in.
    expect(slicedProceeds).toBeLessThan(50_000);
    expect(wholeProceeds).toBeLessThan(50_000);
    await expectBooksBalance();
  });

  it('a 1-cent sale of a tiny position can never pay out more than the position is worth', async () => {
    const artist = await makeArtist('Sliver');
    const u = await makeUser('Sliver');
    expect((await executeTrade(u.id, artist.id, 'buy', 100)).ok).toBe(true);  // the smallest buy: 1 Credit
    const start = await balance(u.id);
    const worth = exitValueCents((await db.prepare('SELECT next_current_price_cents AS p FROM artists WHERE id = ?').get(artist.id) as { p: number }).p,
      (await getHolding(u.id, artist.id))!.shares);
    for (let i = 0; i < 300 && (await getHolding(u.id, artist.id)); i++) await executeTrade(u.id, artist.id, 'sell', 1);
    expect((await balance(u.id)) - start).toBeLessThanOrEqual(worth);
    expect(await balance(u.id)).toBeLessThan(NEXT_STARTING_CREDITS_CENTS);
    await expectBooksBalance();
  });

  it('fractional, tiny and enormous amounts are rounded or refused, never turned into free Credits', async () => {
    const artist = await makeArtist('Odd Amounts');
    const u = await makeUser('OddAmounts');
    for (const amt of [0.4, 0.49, -100, 0, Number.NaN, Number.POSITIVE_INFINITY, -Number.MAX_VALUE, Number.MIN_VALUE]) {
      expect((await executeTrade(u.id, artist.id, 'buy', amt)).ok).toBe(false);
      expect((await executeTrade(u.id, artist.id, 'sell', amt)).ok).toBe(false);
    }
    // Buying with the sell-all sentinel (or more than the balance) is refused, not capped into a free fill.
    expect((await executeTrade(u.id, artist.id, 'buy', SELL_ALL_SENTINEL_CENTS)).ok).toBe(false);
    expect((await executeTrade(u.id, artist.id, 'buy', NEXT_STARTING_CREDITS_CENTS + 1)).ok).toBe(false);
    expect(await balance(u.id)).toBe(NEXT_STARTING_CREDITS_CENTS);
    // 150.6 cents is charged as 151, never 150.
    const r = await executeTrade(u.id, artist.id, 'buy', 150.6);
    expect(r.ok).toBe(true);
    expect(await balance(u.id)).toBe(NEXT_STARTING_CREDITS_CENTS - 151);
    await expectBooksBalance();
  });

  it('buying and immediately selling back, over and over, only ever loses (the fee)', async () => {
    const artist = await makeArtist('Churn');
    const u = await makeUser('Churner');
    for (let i = 0; i < 25; i++) {
      expect((await executeTrade(u.id, artist.id, 'buy', 10_000 + i * 37)).ok).toBe(true);
      expect((await executeTrade(u.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS)).ok).toBe(true);
    }
    expect(await getHolding(u.id, artist.id)).toBeUndefined();
    expect(await balance(u.id)).toBeLessThan(NEXT_STARTING_CREDITS_CENTS);
    await expectBooksBalance();
  });
});

describe('Money glitches — timing and replays', () => {
  it('a replayed request (same idempotency key, even with a different amount or side) never trades twice', async () => {
    const artist = await makeArtist('Replay');
    const u = await makeUser('Replayer');
    const first = await executeTradeRequest(u.id, artist.id, 'buy', 20_000, 'k-1');
    expect(first.status).toBe(200);
    const after = await balance(u.id);
    const again = await Promise.all([
      executeTradeRequest(u.id, artist.id, 'buy', 20_000, 'k-1'),
      executeTradeRequest(u.id, artist.id, 'buy', 90_000, 'k-1'),
      executeTradeRequest(u.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS, 'k-1'),
    ]);
    expect(again.every((r) => r.replayed)).toBe(true);
    expect(await balance(u.id)).toBe(after);
    await expectBooksBalance();
  });

  it("one player's idempotency key never replays someone else's trade (or their balance) to them", async () => {
    const artist = await makeArtist('Key Clash');
    const a = await makeUser('KeyOwner');
    const b = await makeUser('KeyThief');
    await executeTradeRequest(a.id, artist.id, 'buy', 30_000, 'shared-key');
    const r = await executeTradeRequest(b.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS, 'shared-key');
    expect(r.replayed).toBe(false);
    expect(r.status).toBe(400);    // b owns nothing
    expect(await balance(b.id)).toBe(NEXT_STARTING_CREDITS_CENTS);
    await expectBooksBalance();
  });

  it('a pile of simultaneous buys and sells by one player can never sell a share twice or spend a Credit twice', async () => {
    const artist = await makeArtist('Race');
    const u = await makeUser('Racer');
    expect((await executeTrade(u.id, artist.id, 'buy', 200_000)).ok).toBe(true);
    const ops = Array.from({ length: 30 }, (_, i) =>
      i % 3 === 0 ? executeTrade(u.id, artist.id, 'buy', 40_000) : executeTrade(u.id, artist.id, 'sell', i % 2 ? SELL_ALL_SENTINEL_CENTS : 60_000));
    await Promise.all(ops);
    await executeTrade(u.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS);
    expect(await getHolding(u.id, artist.id)).toBeUndefined();
    expect(await balance(u.id)).toBeLessThan(NEXT_STARTING_CREDITS_CENTS);
    await expectBooksBalance();
  });

  it('nothing trades while an artist is halted — buys or sells', async () => {
    const artist = await makeArtist('Halted');
    const u = await makeUser('HaltTrader');
    expect((await executeTrade(u.id, artist.id, 'buy', 20_000)).ok).toBe(true);
    await haltArtistTrading(artist.id, 'test halt');
    const before = await balance(u.id);
    expect((await executeTrade(u.id, artist.id, 'buy', 10_000)).ok).toBe(false);
    expect((await executeTrade(u.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS)).ok).toBe(false);
    expect(await balance(u.id)).toBe(before);
    await resumeArtistTrading(artist.id);
    await expectBooksBalance();
  });

  it('deleting an account while it trades never leaves its Credits or shares spendable, and others are paid the same', async () => {
    const artist = await makeArtist('Leaver');
    const leaver = await makeUser('Leaver');
    const stayer = await makeUser('Stayer');
    await executeTrade(stayer.id, artist.id, 'buy', 40_000);
    await executeTrade(leaver.id, artist.id, 'buy', 40_000);
    const p = (await db.prepare('SELECT next_current_price_cents AS p FROM artists WHERE id = ?').get(artist.id) as { p: number }).p;
    const stayerWorth = exitValueCents(p, (await getHolding(stayer.id, artist.id))!.shares);
    // Buys racing the deletion can only push the price up (a sale racing it is the next test).
    await Promise.all([
      deleteUser(leaver.id),
      executeTrade(leaver.id, artist.id, 'buy', 10_000),
      executeTrade(leaver.id, artist.id, 'buy', 5_000),
    ]);
    expect(await getUserById(leaver.id)).toBeUndefined();
    expect((await executeTrade(leaver.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS)).ok).toBe(false);
    const before = await balance(stayer.id);
    await executeTrade(stayer.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS);
    // The leaver's retired shares hold the price up, so the stayer gets at least what they were worth.
    expect((await balance(stayer.id)) - before).toBeGreaterThanOrEqual(stayerWorth - 1);
    await expectBooksBalance();
  });

  it('a sale racing the account deletion is either paid before the account closes or never happens', async () => {
    const artist = await makeArtist('Leaver Sells');
    const leaver = await makeUser('LeaverSells');
    await executeTrade(leaver.id, artist.id, 'buy', 40_000);
    await Promise.all([deleteUser(leaver.id), executeTrade(leaver.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS)]);
    expect(await getUserById(leaver.id)).toBeUndefined();
    await expectBooksBalance();
  });
});

describe('Money glitches — no other source of Credits', () => {
  it('the only statements that change a balance are the signup grant, a buy, a sell, deleting an account, the owner\'s edit and an artist\'s retirement payout', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const roots = ['lib', 'app', 'components', 'scripts'];
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); continue; }
        if (!/\.(ts|tsx|js|mjs|cjs)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        const src = fs.readFileSync(p, 'utf8');
        for (const m of src.matchAll(/(UPDATE\s+users\s+SET[^'"`]*next_credits_cents|INSERT\s+INTO\s+users[^'"`]*next_credits_cents)/gi)) hits.push(`${p}: ${m[0].slice(0, 80)}`);
      }
    };
    for (const r of roots) walk(r);
    // createUser's INSERT, the buy debit and the sell credit (lib/db.ts), the owner's edit (lib/credit-adjust.ts), and the
    // buy-back when an artist is retired (lib/artist-retirement.ts — paid from the reserve, ledger-backed, reconciled).
    expect(hits.length).toBe(5);
    expect(hits.filter((h) => h.startsWith(path.join('lib', 'artist-retirement.ts')))).toHaveLength(1);
    expect(hits.filter((h) => h.startsWith(path.join('lib', 'db.ts')))).toHaveLength(3);
    expect(hits.filter((h) => h.startsWith(path.join('lib', 'credit-adjust.ts')))).toHaveLength(1);
  });
});

describe('Money glitches — farming starter Credits with extra accounts', () => {
  it('one network address can create at most MAX_SIGNUPS_PER_IP_PER_DAY accounts a day; others are unaffected', async () => {
    const { MAX_SIGNUPS_PER_IP_PER_DAY, recordAttempt, signupBlocked } = await import('./login-guard');
    const ip = `203.0.113.${(seq++ % 200) + 1}`;
    for (let i = 0; i < MAX_SIGNUPS_PER_IP_PER_DAY; i++) {
      expect(await signupBlocked(ip)).toBe(false);
      await recordAttempt('signup', `farm-${seq}-${i}@example.com`, ip, true);
    }
    expect(await signupBlocked(ip)).toBe(true);
    expect(await signupBlocked('198.51.100.7')).toBe(false);
    expect(await signupBlocked(null)).toBe(false);
  });
});

describe('Money glitches — the signup cap leaves this machine alone', () => {
  it('loopback addresses are never capped', async () => {
    const { MAX_SIGNUPS_PER_IP_PER_DAY, recordAttempt, signupBlocked } = await import('./login-guard');
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
      for (let i = 0; i <= MAX_SIGNUPS_PER_IP_PER_DAY; i++) await recordAttempt('signup', `local-${seq++}@example.com`, ip, true);
      expect(await signupBlocked(ip)).toBe(false);
    }
  });
});

describe('Money glitches — the owner\'s Credit editor', () => {
  it('only the owner can set a balance; it goes through the ledger, is audited, and the books still balance', async () => {
    const { setCreditBalance } = await import('./credit-adjust');
    const before = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = 'glitch-owner@example.com';
    try {
      const owner = await createUser({ name: 'Owner', email: 'glitch-owner@example.com', password_hash: 'h' });
      await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(owner.id);
      const otherAdmin = await makeUser('OtherAdmin');
      await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(otherAdmin.id);
      const player = await makeUser('Edited');
      const refused = await setCreditBalance(otherAdmin, player.id, 5_000_000, 'trying');
      expect(refused.ok).toBe(false);
      expect(await balance(player.id)).toBe(NEXT_STARTING_CREDITS_CENTS);
      for (const bad of [-1, 1.5, Number.NaN, 10_000_000_001]) expect((await setCreditBalance(owner, player.id, bad, 'bad amount')).ok).toBe(false);
      expect((await setCreditBalance(owner, player.id, 1_250_000, '')).ok).toBe(false);   // needs a reason
      const up = await setCreditBalance(owner, player.id, 1_250_000, 'Beta prize');
      expect(up.ok).toBe(true);
      expect(await balance(player.id)).toBe(1_250_000);
      await expectBooksBalance();
      const down = await setCreditBalance(owner, player.id, 0, 'Reset after abuse');
      expect(down.ok).toBe(true);
      expect(await balance(player.id)).toBe(0);
      await expectBooksBalance();
      const log = (await db.prepare("SELECT detail FROM admin_audit_log WHERE action = 'credits_changed' AND target_id = ? ORDER BY id").all(String(player.id))) as { detail: string }[];
      expect(log.map((l) => l.detail)).toEqual(['10,000 Credits → 12,500 Credits: Beta prize', '12,500 Credits → 0 Credits: Reset after abuse']);
    } finally {
      process.env.ADMIN_EMAILS = before;
    }
  });

  it('staff other than the owner can\'t buy, but can still sell what they hold', async () => {
    const before = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = 'glitch-owner2@example.com';
    try {
      const artist = await makeArtist('Insider');
      const staff = await makeUser('Staffer');
      expect((await executeTrade(staff.id, artist.id, 'buy', 20_000)).ok).toBe(true);   // bought as a player
      await db.prepare("UPDATE users SET role = 'internal' WHERE id = ?").run(staff.id);
      const r = await executeTrade(staff.id, artist.id, 'buy', 10_000);
      expect(r.ok).toBe(false);
      expect(r.ok ? '' : r.error).toMatch(/Staff accounts/);
      expect((await executeTrade(staff.id, artist.id, 'sell', SELL_ALL_SENTINEL_CENTS)).ok).toBe(true);
      const owner = await createUser({ name: 'Owner2', email: 'glitch-owner2@example.com', password_hash: 'h' });
      await db.prepare("UPDATE users SET role = 'admin', account_type = NULL WHERE id = ?").run(owner.id);
      expect((await executeTrade(owner.id, artist.id, 'buy', 10_000)).ok).toBe(true);
      await expectBooksBalance();
    } finally {
      process.env.ADMIN_EMAILS = before;
    }
  });
});
