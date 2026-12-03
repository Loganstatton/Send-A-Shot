import { describe, expect, it } from 'vitest';

const { createArtist, createUser, executeTrade, getArtist, getNextMarket, getNextArtistsByIds, getHolding, searchNextArtists } = await import('./db') as any;
const { getNextRoster, setListedOnNext } = await import('./next-roster');

let seq = 0;
const user = async () => { seq++; return createUser({ name: `Roster User ${seq}`, email: `roster-${seq}@example.com`, password_hash: 'x' }); };
const artist = async () => { seq++; return createArtist({ name: `Roster Artist ${seq}`, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7,
  original_song_response: 7, brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 }); };
const ids = async () => new Set((await getNextMarket()).map((r: any) => r.artist.id));

describe('NEXT roster — hide and relist', () => {
  it('hiding takes an artist off the market, stops buys, keeps the holder able to sell, and relisting brings it back', async () => {
    const staff = await user(); const holder = await user(); const newcomer = await user();
    const a = await artist();
    expect((await executeTrade(holder.id, a.id, 'buy', 50_000)).ok).toBe(true);
    expect((await ids()).has(a.id)).toBe(true);

    expect((await setListedOnNext([a.id], false, { id: staff.id, name: staff.name })).changed).toEqual([a.id]);
    expect((await getArtist(a.id)).stage).toBe('passed');
    expect((await ids()).has(a.id)).toBe(false);                                     // Discover, genre hubs, leaderboard movers
    expect((await getNextArtistsByIds([a.id], { listedOnly: true })).has(a.id)).toBe(false);   // Feed, collections
    expect((await getNextArtistsByIds([a.id])).has(a.id)).toBe(true);                // a player's own Watchlist still finds it
    expect((await searchNextArtists(a.name)).some((r: any) => r.id === a.id)).toBe(false);                 // search
    expect((await getNextRoster()).find((r) => r.id === a.id)).toMatchObject({ listed: false, holders: 1 });

    const refused = await executeTrade(newcomer.id, a.id, 'buy', 50_000);
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/no longer listed/);
    const sold = await executeTrade(holder.id, a.id, 'sell', 999_999_999_999);       // sell everything
    expect(sold.ok).toBe(true);
    expect(Number((await getHolding(holder.id, a.id))?.shares ?? 0)).toBe(0);

    expect((await setListedOnNext([a.id], false, { id: staff.id, name: staff.name })).changed).toEqual([]);   // already hidden: no-op
    expect((await setListedOnNext([a.id], true, { id: staff.id, name: staff.name })).changed).toEqual([a.id]);
    expect((await getArtist(a.id)).stage).toBe('watchlist');
    expect((await ids()).has(a.id)).toBe(true);
    expect((await executeTrade(newcomer.id, a.id, 'buy', 50_000)).ok).toBe(true);
  });

  it('ignores ids that are not artists', async () => {
    const staff = await user();
    expect((await setListedOnNext([0, -1, 99999999], false, { id: staff.id, name: staff.name })).changed).toEqual([]);
  });
});
