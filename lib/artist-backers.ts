import { db } from './pg';
import { FOUNDING_EDITION_SPOTS } from './artist-promo';

// An artist's backers in the order they found them (the Artist dashboard's "Your backers"). Each player's first buy
// of an artist is recorded once, with its backer number, in next_founding_believers (lib/db.ts), and that number,
// date and name are already public on the player's Founding cards. How much anyone holds is not shown here: that's
// the player's to share (Settings → show positions). Only a total of who still holds is given.

export type ArtistBacker = {
  rank: number;              // backer number: 1 = first ever
  userId: number | null;     // null for a suspended account (not named or linked)
  name: string;
  avatarUrl: string | null;
  backedAt: string;          // their first buy
  foundingEdition: boolean;  // one of the first FOUNDING_EDITION_SPOTS
};

export async function getArtistBackers(artistId: number, limit = 500): Promise<{ backers: ArtistBacker[]; total: number; stillBacking: number }> {
  const rows = (await db.prepare(`
    SELECT f.discovery_rank, f.purchased_at, u.id AS user_id, u.name, u.avatar_url, u.suspended_at
    FROM next_founding_believers f JOIN users u ON u.id = f.user_id
    WHERE f.artist_id = ? ORDER BY f.discovery_rank ASC, f.id ASC LIMIT ?`).all(artistId, limit)) as
    { discovery_rank: number; purchased_at: string; user_id: number; name: string; avatar_url: string | null; suspended_at: string | null }[];
  const total = Number(((await db.prepare('SELECT COUNT(*) AS c FROM next_founding_believers WHERE artist_id = ?').get(artistId)) as { c: number }).c);
  const stillBacking = Number(((await db.prepare('SELECT COUNT(*) AS c FROM next_holdings WHERE artist_id = ? AND shares > 0.000001').get(artistId)) as { c: number }).c);
  const backers = rows.map((r) => {
    const rank = Number(r.discovery_rank);
    const hidden = Boolean(r.suspended_at);
    return {
      rank,
      userId: hidden ? null : Number(r.user_id),
      name: hidden ? 'Removed account' : r.name,
      avatarUrl: hidden ? null : r.avatar_url,
      backedAt: r.purchased_at,
      foundingEdition: rank <= FOUNDING_EDITION_SPOTS,
    };
  });
  return { backers, total, stillBacking };
}
