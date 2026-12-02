import { describe, expect, it } from 'vitest';

// Phase 2: the market event log that drives the live pages, the anonymous tape and the candles.
const { createArtist, createUser, executeTrade, getArtist, db } = await import('./db');
const { getMarketPulse, getTradeTape, getCandles } = await import('./market-events');
const { applyDepthChange, haltArtistTrading, resumeArtistTrading, reconcileMarket } = await import('./market-ledger');
const { SELL_ALL_SENTINEL_CENTS } = await import('./next-market');

let seq = 0;
const makeUser = async () => { seq++; return createUser({ name: `Live ${seq}`, email: `live-${seq}@example.com`, password_hash: 'x' }); };
const makeArtist = async () => { seq++; return createArtist({ name: `Live Artist ${seq}`, genre: 'Pop', music_talent: 6, growth_velocity: 6, engagement_quality: 6,
  original_song_response: 6, brand_personality: 6, content_consistency: 6, commercial_potential: 6, professionalism: 6 }); };
const events = async (artistId: number) => (await db.prepare('SELECT *, id AS seq FROM next_market_events WHERE artist_id = ? ORDER BY id').all(artistId)) as Record<string, unknown>[];

describe('market events', () => {
  it('every trade writes exactly one event, with the price after it, in the same transaction', async () => {
    const a = await makeArtist(); const u = await makeUser();
    const buy = await executeTrade(u.id, a.id, 'buy', 50_000); if (!buy.ok) throw new Error(buy.error);
    const sell = await executeTrade(u.id, a.id, 'sell', 20_000); if (!sell.ok) throw new Error(sell.error);
    const ev = await events(a.id);
    expect(ev.map((e) => e.kind)).toEqual(['listed', 'trade', 'trade']);
    expect(ev[1]).toMatchObject({ side: 'buy', credits_cents: 50_000, fee_cents: 250 });
    expect(ev[2]).toMatchObject({ side: 'sell', fee_cents: 0 });
    const txs = (await db.prepare('SELECT id FROM next_transactions WHERE artist_id = ? ORDER BY id').all(a.id)) as { id: number }[];
    expect(ev.slice(1).map((e) => Number(e.transaction_id))).toEqual(txs.map((t) => Number(t.id)));
    expect(Number(ev[2].price_after_cents)).toBeCloseTo(Number((await getArtist(a.id))!.next_current_price_cents), 9);
  });

  it('a refused trade writes no event', async () => {
    const a = await makeArtist(); const u = await makeUser();
    await executeTrade(u.id, a.id, 'buy', 1_000);
    const before = (await events(a.id)).length;
    expect((await executeTrade(u.id, a.id, 'buy', 99_000_000)).ok).toBe(false);          // more than the balance
    expect((await executeTrade(u.id, a.id, 'buy', 50)).ok).toBe(false);                  // below the minimum
    expect((await events(a.id)).length).toBe(before);
  });

  it('a trade rolled back by the books check writes no event (and the pause is recorded)', async () => {
    const a = await makeArtist(); const u = await makeUser();
    const b = await executeTrade(u.id, a.id, 'buy', 30_000); if (!b.ok) throw new Error(b.error);
    await db.prepare('UPDATE artists SET next_reserve_cents = next_reserve_cents - 5000 WHERE id = ?').run(a.id);   // tamper
    expect((await executeTrade(u.id, a.id, 'sell', SELL_ALL_SENTINEL_CENTS)).ok).toBe(false);
    const ev = await events(a.id);
    expect(ev.filter((e) => e.kind === 'trade')).toHaveLength(1);
    expect(ev[ev.length - 1].kind).toBe('halt');
    await db.prepare('UPDATE artists SET next_reserve_cents = next_reserve_cents + 5000 WHERE id = ?').run(a.id);
    await resumeArtistTrading(a.id);
    expect((await events(a.id)).at(-1)!.kind).toBe('resume');
  });

  it('simultaneous trades on one artist are logged in the order they committed: each price-after matches the price history', async () => {
    const a = await makeArtist(); const users = await Promise.all(Array.from({ length: 10 }, makeUser));
    await Promise.all(users.map((u, i) => executeTrade(u.id, a.id, 'buy', 10_000 + i * 1_000)));
    const ev = (await events(a.id)).filter((e) => e.kind === 'trade');
    const hist = (await db.prepare('SELECT price_cents FROM next_price_history WHERE artist_id = ? ORDER BY id').all(a.id)) as { price_cents: number }[];
    expect(ev.map((e) => Number(e.price_after_cents))).toEqual(hist.slice(1).map((h) => Number(h.price_cents)));
    const seqs = ev.map((e) => Number(e.seq));
    expect([...seqs].sort((x, y) => x - y)).toEqual(seqs);
  });

  it('the trade tape is anonymous: no user id or name anywhere in it', async () => {
    const a = await makeArtist(); const u = await makeUser();
    await executeTrade(u.id, a.id, 'buy', 12_345);
    const tape = await getTradeTape(a.id);
    expect(tape).toHaveLength(1);
    expect(Object.keys(tape[0]).sort()).toEqual(['createdAt', 'creditsCents', 'fillPriceCents', 'seq', 'shares', 'side']);
    expect(JSON.stringify(tape)).not.toContain(u.name);
    const cols = (await db.prepare("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'next_market_events'").all()) as { column_name: string }[];
    expect(cols.map((c) => c.column_name)).not.toContain('user_id');
  });

  it('the pulse changes on a trade, a pause, a resume and a depth change — and not otherwise', async () => {
    const a = await makeArtist(); const u = await makeUser(); const admin = await makeUser();
    await executeTrade(u.id, a.id, 'buy', 10_000);
    const p0 = await getMarketPulse(a.id);
    expect((await getMarketPulse(a.id)).fingerprint).toBe(p0.fingerprint);
    await executeTrade(u.id, a.id, 'buy', 10_000);
    const p1 = await getMarketPulse(a.id); expect(p1.fingerprint).not.toBe(p0.fingerprint);
    await haltArtistTrading(a.id, 'test');
    const p2 = await getMarketPulse(a.id); expect(p2.fingerprint).not.toBe(p1.fingerprint); expect(p2.artist!.halted).toBe(true);
    await resumeArtistTrading(a.id);
    const p3 = await getMarketPulse(a.id); expect(p3.artist!.halted).toBe(false); expect(p3.fingerprint).not.toBe(p2.fingerprint);
    const d = Number((await getArtist(a.id))!.next_depth_cents);
    const r = await applyDepthChange(a.id, Math.round(d * 1.1), admin.id); if (!r.ok) throw new Error(r.error);
    expect((await getMarketPulse(a.id)).fingerprint).not.toBe(p3.fingerprint);
    // the market-wide pulse moves too
    const g = await getMarketPulse();
    await executeTrade(u.id, a.id, 'sell', 1_000);
    expect((await getMarketPulse()).fingerprint).not.toBe(g.fingerprint);
  });

  it('candles come from the logged trades; reconciliation checks every trade is logged', async () => {
    const a = await makeArtist(); const u = await makeUser();
    await executeTrade(u.id, a.id, 'buy', 40_000); await executeTrade(u.id, a.id, 'sell', 10_000);
    const c = await getCandles(a.id, '1d');
    expect(c).toHaveLength(1);
    expect(c[0].trades).toBe(2);
    expect(c[0].volumeCents).toBe(40_000 + (Number(((await events(a.id)).at(-1)!).credits_cents)));
    expect((await reconcileMarket()).issues.filter((i) => i.check === 'trade_events_recorded')).toEqual([]);
    await db.prepare("DELETE FROM next_market_events WHERE artist_id = ? AND kind = 'trade' AND side = 'sell'").run(a.id);
    expect((await reconcileMarket()).issues.map((i) => i.check)).toContain('trade_events_recorded');
  });
});
