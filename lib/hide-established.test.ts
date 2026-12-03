import { describe, expect, it } from 'vitest';

const { MIGRATIONS, ESTABLISHED_ARTISTS_HIDDEN_BEFORE_BETA } = await import('./db-schema');
const { createArtist, createUser, db, executeTrade, getArtist, getArtistLog, getNextMarket } = await import('./db') as any;
const { reconcileMarket } = await import('./market-ledger') as any;

const m018 = MIGRATIONS.find((m) => m.id === '018_hide_established_artists')!;
const mk = (name: string) => createArtist({ name, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7, original_song_response: 7,
  brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 });

describe('migration 018 — hide the established stars before the beta', () => {
  it('lists exactly the 44 established artists, and not the five emerging ones', () => {
    expect(ESTABLISHED_ARTISTS_HIDDEN_BEFORE_BETA).toHaveLength(44);
    for (const n of ['Drake', 'Beyoncé', 'Tyler, The Creator', 'Imagine Dragons']) expect(ESTABLISHED_ARTISTS_HIDDEN_BEFORE_BETA).toContain(n);
    for (const n of ['GOTHBOY', 'JESXY', 'Lucky The Rapper', 'M-Theory Audio', 'Alexisonfire']) expect(ESTABLISHED_ARTISTS_HIDDEN_BEFORE_BETA).not.toContain(n);
  });

  it('hides those by exact name, keeps everyone else, keeps holders able to sell, logs it, and runs only once', async () => {
    const star = await mk('Beyoncé');
    const comma = await mk('Tyler, The Creator');
    const emerging = await mk('GOTHBOY');
    const lookalike = await mk('Drake Jr');                      // not an exact match: untouched
    const holder = await createUser({ name: 'Star Holder', email: 'star-holder@example.com', password_hash: 'x' });
    expect((await executeTrade(holder.id, star.id, 'buy', 30_000)).ok).toBe(true);

    await db.exec(m018.sql);
    expect((await getArtist(star.id)).stage).toBe('passed');
    expect((await getArtist(comma.id)).stage).toBe('passed');
    expect((await getArtist(emerging.id)).stage).not.toBe('passed');
    expect((await getArtist(lookalike.id)).stage).not.toBe('passed');
    const listed = new Set((await getNextMarket()).map((r: any) => r.artist.id));
    expect(listed.has(star.id)).toBe(false);
    expect(listed.has(emerging.id)).toBe(true);
    expect((await getArtistLog(star.id)).some((e: any) => /Hidden from NEXT before the beta/.test(e.message))).toBe(true);
    const audit = await db.prepare("SELECT COUNT(*) AS c FROM admin_audit_log WHERE action = 'artist_hidden_from_next' AND target_id = ?").get(String(star.id));
    expect(Number(audit.c)).toBe(1);

    // buying stops; the holder sells out; the books still balance
    const other = await createUser({ name: 'Late Buyer', email: 'late-buyer@example.com', password_hash: 'x' });
    expect((await executeTrade(other.id, star.id, 'buy', 30_000)).ok).toBe(false);
    expect((await executeTrade(holder.id, star.id, 'sell', 999_999_999_999)).ok).toBe(true);
    expect((await reconcileMarket()).ok).toBe(true);

    // running it again changes nothing and logs nothing more
    await db.exec(m018.sql);
    const again = await db.prepare("SELECT COUNT(*) AS c FROM admin_audit_log WHERE action = 'artist_hidden_from_next' AND target_id = ?").get(String(star.id));
    expect(Number(again.c)).toBe(1);
  });
});
