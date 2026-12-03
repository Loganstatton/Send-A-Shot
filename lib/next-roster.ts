import { addLogEntry, db, getArtist, getAllArtists, updateArtist, type Actor } from './db';

// Which artists are on NEXT. "Hidden" is the long-standing off-the-market state (stage 'passed', the same as an
// artist's own opt-out): gone from Discover, search, the Feed, collections and new-artist lists; nobody can buy;
// anyone still holding shares keeps the page and can sell out. Nothing is deleted: prices, trades and history stay.
export type RosterRow = { id: number; name: string; genre: string | null; listed: boolean; holders: number };

export async function getNextRoster(): Promise<RosterRow[]> {
  const holders = new Map(((await db.prepare('SELECT artist_id, COUNT(DISTINCT user_id) AS c FROM next_holdings WHERE shares > 0 GROUP BY artist_id').all()) as { artist_id: number; c: number }[])
    .map((r) => [Number(r.artist_id), Number(r.c)]));
  return (await getAllArtists())
    .map((a) => ({ id: a.id, name: a.name, genre: a.genre ?? null, listed: a.stage !== 'passed', holders: holders.get(a.id) ?? 0 }))
    .sort((x, y) => x.name.localeCompare(y.name));
}

// Hide or relist. Relisting puts a hidden artist back on Scout's Watchlist stage. Returns how many changed.
export async function setListedOnNext(ids: number[], listed: boolean, actor: Actor): Promise<{ changed: number[] }> {
  const changed: number[] = [];
  for (const id of [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0)) {
    const artist = await getArtist(id);
    if (!artist || (artist.stage !== 'passed') === listed) continue;
    await updateArtist(id, { stage: listed ? 'watchlist' : 'passed' } as never, actor);
    await addLogEntry(id, { type: 'note', message: listed ? 'Relisted on NEXT from Admin → NEXT roster.' : 'Hidden from NEXT from Admin → NEXT roster (holders can still sell).' }, actor);
    changed.push(id);
  }
  return { changed };
}
