import { addLogEntry, db, getArtist, getAllArtists, updateArtist, type Actor } from './db';
import { getChannelsStats, getVideosChannelIds } from './youtube';

// Which artists are on NEXT. "Hidden" is the long-standing off-the-market state (stage 'passed', the same as an
// artist's own opt-out): gone from Discover, search, the Feed, collections and new-artist lists; nobody can buy;
// anyone still holding shares keeps the page and can sell out. Nothing is deleted: prices, trades and history stay.
export type RosterRow = { id: number; name: string; genre: string | null; listed: boolean; holders: number; country: string | null };

export async function getNextRoster(): Promise<RosterRow[]> {
  const holders = new Map(((await db.prepare('SELECT artist_id, COUNT(DISTINCT user_id) AS c FROM next_holdings WHERE shares > 0 GROUP BY artist_id').all()) as { artist_id: number; c: number }[])
    .map((r) => [Number(r.artist_id), Number(r.c)]));
  return (await getAllArtists())
    .map((a) => ({ id: a.id, name: a.name, genre: a.genre ?? null, listed: a.stage !== 'passed', holders: holders.get(a.id) ?? 0, country: a.country_code ?? null }))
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

// NEXT is US-only for now (lib/us-only.ts). Looks up the country each listed artist's YouTube channel gives on its
// About page and stores it (artists.country_code; '' when the channel doesn't say). The channel comes from the
// discovery candidate the artist was approved from, or else from their featured video. A few quota units in all.
export async function checkListedCountries(): Promise<{ ok: true; checked: number; noChannel: string[] } | { ok: false; error: string }> {
  const artists = (await db.prepare(`
    SELECT a.id, a.name, a.featured_video_id,
      (SELECT c.yt_channel_id FROM discovery_candidates c WHERE c.artist_id = a.id AND c.yt_channel_id IS NOT NULL ORDER BY c.id DESC LIMIT 1) AS channel_id
    FROM artists a WHERE a.stage != 'passed'
  `).all()) as { id: number; name: string; featured_video_id: string | null; channel_id: string | null }[];
  const channelOf = new Map<number, string>();
  for (const a of artists) if (a.channel_id) channelOf.set(Number(a.id), a.channel_id);
  const needVideo = artists.filter((a) => !a.channel_id && a.featured_video_id);
  for (let i = 0; i < needVideo.length; i += 50) {
    const batch = needVideo.slice(i, i + 50);
    const r = await getVideosChannelIds(batch.map((a) => a.featured_video_id!));
    if (!r.ok) return { ok: false, error: r.error };
    const byVideo = new Map(r.data.map((v) => [v.videoId, v.channelId]));
    for (const a of batch) { const c = byVideo.get(a.featured_video_id!); if (c) channelOf.set(Number(a.id), c); }
  }
  const channels = [...new Set(channelOf.values())];
  const countryByChannel = new Map<string, string>();
  for (let i = 0; i < channels.length; i += 50) {
    const r = await getChannelsStats(channels.slice(i, i + 50));
    if (!r.ok) return { ok: false, error: r.error };
    for (const c of r.data) countryByChannel.set(c.channelId, c.country ?? '');
  }
  let checked = 0;
  for (const [artistId, channelId] of channelOf) {
    if (!countryByChannel.has(channelId)) continue;
    await db.prepare('UPDATE artists SET country_code = ? WHERE id = ?').run(countryByChannel.get(channelId), artistId);
    checked++;
  }
  return { ok: true, checked, noChannel: artists.filter((a) => !channelOf.has(Number(a.id))).map((a) => a.name) };
}
