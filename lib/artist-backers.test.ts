import { describe, expect, it } from 'vitest';

const { createArtist, createUser, db, executeTrade } = await import('./db');
const { getArtistBackers } = await import('./artist-backers');

let seq = 0;
async function trader(label: string) {
  seq++;
  const u = await createUser({ name: `${label} ${seq}`, email: `backers-${label.toLowerCase()}-${seq}@example.com`, password_hash: 'h' });
  await db.prepare("UPDATE users SET account_type = 'trader', account_status = 'approved' WHERE id = ?").run(u.id);
  return u;
}

describe('An artist’s backers, oldest first', () => {
  it('lists every backer by backer number with their first-backed date; selling keeps the number; suspended accounts aren’t named', async () => {
    const artist = await createArtist({ name: `Backed Artist ${Date.now()}`, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7, original_song_response: 7,
      brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 });
    expect((await getArtistBackers(artist.id)).total).toBe(0);
    const people = [];
    for (const n of ['First', 'Second', 'Third']) {
      const u = await trader(n);
      expect((await executeTrade(u.id, artist.id, 'buy', 5_000)).ok).toBe(true);
      people.push(u);
    }
    // The first backer buys again (no new number) and the second sells out (keeps theirs).
    expect((await executeTrade(people[0].id, artist.id, 'buy', 2_000)).ok).toBe(true);
    expect((await executeTrade(people[1].id, artist.id, 'sell', 999_999_999)).ok).toBe(true);
    await db.prepare('UPDATE users SET suspended_at = ? WHERE id = ?').run(new Date().toISOString(), people[2].id);

    const r = await getArtistBackers(artist.id);
    expect(r.total).toBe(3);
    expect(r.stillBacking).toBe(2);   // the second sold out
    expect(r.backers.map((b) => b.rank)).toEqual([1, 2, 3]);
    expect(r.backers[0]).toMatchObject({ userId: people[0].id, name: people[0].name, foundingEdition: true });
    expect(r.backers[1]).toMatchObject({ userId: people[1].id, name: people[1].name });
    expect(r.backers[2]).toMatchObject({ userId: null, name: 'Removed account' });
    expect(r.backers[0].backedAt <= r.backers[1].backedAt && r.backers[1].backedAt <= r.backers[2].backedAt).toBe(true);
  });

  it('only the first ten get the Founding Edition mark', async () => {
    const artist = await createArtist({ name: `Popular Artist ${Date.now()}`, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7, original_song_response: 7,
      brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 });
    for (let i = 0; i < 11; i++) {
      const u = await trader(`Fan${i}`);
      expect((await executeTrade(u.id, artist.id, 'buy', 1_000)).ok).toBe(true);
    }
    const r = await getArtistBackers(artist.id);
    expect(r.backers.filter((b) => b.foundingEdition).map((b) => b.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(r.backers[10].foundingEdition).toBe(false);
  });
});
