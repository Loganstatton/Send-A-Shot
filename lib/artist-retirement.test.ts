import { describe, expect, it } from 'vitest';

// Retiring an artist (lib/artist-retirement.ts): every holder is paid their position's full current value, the
// books still balance, and the Founding Believer records survive.
const { createArtist, createUser, db, executeTrade, getHolding, getUserById, getFoundingBelieverRecordsForUser, getArtist } = await import('./db');
const { reconcileMarket } = await import('./market-ledger');
const { exitValueCents } = await import('./next-market');
const { retireArtist, previewRetirement, getRetirementCandidates } = await import('./artist-retirement');
const { getNotificationsForUser } = await import('./notifications');

let seq = 0;
async function makeUser(label: string, role = 'public') {
  seq++;
  const u = await createUser({ name: `${label} ${seq}`, email: `retire-${label.toLowerCase()}-${seq}@example.com`, password_hash: 'hash' });
  await db.prepare('UPDATE users SET email_verified_at = ?, role = ? WHERE id = ?').run(new Date().toISOString(), role, u.id);
  return (await getUserById(u.id))!;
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
}

describe('Retiring an artist from NEXT', () => {
  it('pays every holder what their position is worth now, keeps the books balanced and the Founding Believer cards', async () => {
    const admin = await makeUser('Admin', 'admin');
    const artist = await makeArtist('Scanned');
    const a = await makeUser('Early');
    const b = await makeUser('Late');
    const c = await makeUser('Exited');
    expect((await executeTrade(a.id, artist.id, 'buy', 40_000)).ok).toBe(true);
    expect((await executeTrade(b.id, artist.id, 'buy', 120_000)).ok).toBe(true);
    expect((await executeTrade(c.id, artist.id, 'buy', 10_000)).ok).toBe(true);
    expect((await executeTrade(c.id, artist.id, 'sell', 1_000_000_000)).ok).toBe(true);   // sold out before
    const priceNow = (await getArtist(artist.id))!.next_current_price_cents!;
    const depth = (await getArtist(artist.id))!.next_depth_cents ?? undefined;
    const ha = (await getHolding(a.id, artist.id))!;
    const hb = (await getHolding(b.id, artist.id))!;
    const owedA = exitValueCents(priceNow, Number(ha.shares), depth);
    const owedB = exitValueCents(priceNow, Number(hb.shares), depth);
    const [beforeA, beforeB, beforeC] = [await balance(a.id), await balance(b.id), await balance(c.id)];

    const preview = (await previewRetirement(artist.id))!;
    expect(preview.holders).toBe(2);
    expect(preview.payoutCents).toBe(owedA + owedB);
    expect((await getRetirementCandidates()).some((p) => p.artistId === artist.id)).toBe(true);

    expect((await retireArtist(b, artist.id, 'x')).ok).toBe(false);                 // admins only
    expect((await retireArtist(admin, artist.id, '  ')).ok).toBe(false);            // a reason is required
    const r = await retireArtist(admin, artist.id, 'Didn’t sign up — artist-first NEXT');
    expect(r.ok).toBe(true);

    expect(await balance(a.id)).toBe(beforeA + owedA);
    expect(await balance(b.id)).toBe(beforeB + owedB);
    expect(await balance(c.id)).toBe(beforeC);
    expect(await getHolding(a.id, artist.id)).toBeUndefined();
    const after = (await getArtist(artist.id))!;
    expect(after.next_listed).toBe(false);
    expect(after.next_trading_halted_at).toBeTruthy();
    expect(Number(after.next_reserve_cents)).toBe(0);
    expect((await getFoundingBelieverRecordsForUser(a.id)).some((f) => f.artist_id === artist.id)).toBe(true);
    await expectBooksBalance();

    // nobody can buy it again, and it's not a candidate any more; retiring twice is refused
    expect((await executeTrade(a.id, artist.id, 'buy', 1_000)).ok).toBe(false);
    expect((await getRetirementCandidates()).some((p) => p.artistId === artist.id)).toBe(false);
    expect((await retireArtist(admin, artist.id, 'again')).ok).toBe(false);

    // the holder is told, whatever their notification settings
    await db.prepare('UPDATE users SET notify_portfolio_milestones = 0 WHERE id = ?').run(a.id);
    const notes = await getNotificationsForUser((await getUserById(a.id))!);
    expect(notes.some((n) => n.kind === 'artist_retired' && n.artistId === artist.id && n.message.includes('bought back'))).toBe(true);
  });

  it('an artist nobody holds retires cleanly; artists who signed up are never candidates', async () => {
    const admin = await makeUser('Admin2', 'admin');
    const empty = await makeArtist('Untouched');
    await executeTrade((await makeUser('Tmp')).id, empty.id, 'buy', 5_000).then(async () => {});
    const joined = await makeArtist('Joined');
    await db.prepare("UPDATE artists SET score_source = 'artist_signup' WHERE id = ?").run(joined.id);
    await executeTrade((await makeUser('Fan')).id, joined.id, 'buy', 5_000);
    expect((await getRetirementCandidates()).some((p) => p.artistId === joined.id)).toBe(false);
    const fresh = await makeArtist('NeverTraded');
    await getArtist(fresh.id);
    const r = await retireArtist(admin, empty.id, 'scan listing');
    expect(r.ok).toBe(true);
    await expectBooksBalance();
  });
});

describe('Only artists who join NEXT', () => {
  it('with the setting on, a Scout-approved scan artist stays off NEXT; retired artists can’t be relisted', async () => {
    const { setSignupOnlyListing, applyListingPolicyToNewArtist, signupOnlyListing } = await import('./next-listing');
    const { getNextMarket } = await import('./db');
    const { setListedOnNext } = await import('./next-roster');
    const admin = await makeUser('Admin3', 'admin');
    const before = await makeArtist('BeforeSetting');
    await applyListingPolicyToNewArtist(before.id);
    expect((await getArtist(before.id))!.next_listed).toBe(true);
    await setSignupOnlyListing(true);
    expect(await signupOnlyListing()).toBe(true);
    const scanned = await makeArtist('ScannedLater');
    await applyListingPolicyToNewArtist(scanned.id);
    expect((await getArtist(scanned.id))!.next_listed).toBe(false);
    expect((await getArtist(scanned.id))!.stage).not.toBe('passed');       // Scout still has it in its pipeline
    const fan = await makeUser('Fan2');
    expect((await executeTrade(fan.id, scanned.id, 'buy', 1_000)).ok).toBe(false);
    await setSignupOnlyListing(false);

    const r = await retireArtist(admin, before.id, 'scan listing');
    expect(r.ok).toBe(true);
    expect((await getArtist(before.id))!.next_listed).toBe(false);
    const relist = await setListedOnNext([before.id], true, { id: admin.id, name: admin.name } as never);
    expect(relist.changed).toEqual([]);
    expect((await getNextMarket()).some((row) => row.artist.id === before.id)).toBe(false);
  });
});
