import { addLogEntry, db, getArtist, getAllArtists, updateArtist, type Actor } from './db';
import { getChannelsStats, getVideosStats, type YoutubeChannelStats, type YoutubeVideoStats } from './youtube';
import { aiGeneratedReason } from './ai-music';
import { isListedOnNext } from './next-listing';

// Which artists are on NEXT. "Hidden" is the long-standing off-the-market state (stage 'passed', the same as an
// artist's own opt-out): gone from Discover, search, the Feed, collections and new-artist lists; nobody can buy;
// anyone still holding shares keeps the page and can sell out. Nothing is deleted: prices, trades and history stay.
export type RosterRow = { id: number; name: string; genre: string | null; listed: boolean; retired: boolean; holders: number; country: string | null; aiFlag: string | null };

export async function getNextRoster(): Promise<RosterRow[]> {
  const holders = new Map(((await db.prepare('SELECT artist_id, COUNT(DISTINCT user_id) AS c FROM next_holdings WHERE shares > 0 GROUP BY artist_id').all()) as { artist_id: number; c: number }[])
    .map((r) => [Number(r.artist_id), Number(r.c)]));
  return (await getAllArtists())
    .map((a) => ({ id: a.id, name: a.name, genre: a.genre ?? null, listed: isListedOnNext(a), retired: !!a.next_retired_at, holders: holders.get(a.id) ?? 0, country: a.country_code ?? null, aiFlag: a.ai_flag ?? null }))
    .sort((x, y) => x.name.localeCompare(y.name));
}

// Hide or relist. Relisting puts a hidden artist back on Scout's Watchlist stage. Returns how many changed.
export async function setListedOnNext(ids: number[], listed: boolean, actor: Actor): Promise<{ changed: number[] }> {
  const changed: number[] = [];
  for (const id of [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0)) {
    const artist = await getArtist(id);
    if (!artist || isListedOnNext(artist) === listed) continue;
    if (listed && artist.next_retired_at) continue;   // a retired artist's holders were paid out; it doesn't come back
    if (listed && artist.next_listed === false) await db.prepare('UPDATE artists SET next_listed = TRUE WHERE id = ?').run(id);
    if (artist.stage === 'passed' || !listed) await updateArtist(id, { stage: listed ? 'watchlist' : 'passed' } as never, actor);
    await addLogEntry(id, { type: 'note', message: listed ? 'Relisted on NEXT from Admin → NEXT roster.' : 'Hidden from NEXT from Admin → NEXT roster (holders can still sell).' }, actor);
    changed.push(id);
  }
  return { changed };
}

// The roster check (Admin → NEXT roster): for every listed artist, the country their YouTube channel gives
// (artists.country_code; '' when it doesn't say — NEXT is US-only for now, lib/us-only.ts) and whether the channel or
// their featured video says the music is AI-generated (artists.ai_flag, with the reason; lib/ai-music.ts). The channel
// comes from the discovery candidate they were approved from, or from their featured video. A few quota units.
export async function checkListedCountries(): Promise<{ ok: true; checked: number; noChannel: string[]; aiFlagged: string[] } | { ok: false; error: string }> {
  const artists = (await db.prepare(`
    SELECT a.id, a.name, a.featured_video_id,
      (SELECT c.yt_channel_id FROM discovery_candidates c WHERE c.artist_id = a.id AND c.yt_channel_id IS NOT NULL ORDER BY c.id DESC LIMIT 1) AS channel_id
    FROM artists a WHERE a.stage != 'passed' AND a.next_listed
  `).all()) as { id: number; name: string; featured_video_id: string | null; channel_id: string | null }[];
  const channelOf = new Map<number, string>();
  for (const a of artists) if (a.channel_id) channelOf.set(Number(a.id), a.channel_id);
  const videos = new Map<string, YoutubeVideoStats>();
  const withVideo = artists.filter((a) => a.featured_video_id);
  for (let i = 0; i < withVideo.length; i += 50) {
    const r = await getVideosStats(withVideo.slice(i, i + 50).map((a) => a.featured_video_id!));
    if (!r.ok) return { ok: false, error: r.error };
    for (const v of r.data) videos.set(v.videoId, v);
  }
  for (const a of withVideo) {
    const c = videos.get(a.featured_video_id!)?.channelId;
    if (c && !channelOf.has(Number(a.id))) channelOf.set(Number(a.id), c);
  }
  const channels = [...new Set(channelOf.values())];
  const channelInfo = new Map<string, YoutubeChannelStats>();
  for (let i = 0; i < channels.length; i += 50) {
    const r = await getChannelsStats(channels.slice(i, i + 50));
    if (!r.ok) return { ok: false, error: r.error };
    for (const c of r.data) channelInfo.set(c.channelId, c);
  }
  let checked = 0;
  const aiFlagged: string[] = [];
  for (const a of artists) {
    const id = Number(a.id);
    const channel = channelOf.has(id) ? channelInfo.get(channelOf.get(id)!) : undefined;
    const video = a.featured_video_id ? videos.get(a.featured_video_id) : undefined;
    if (!channel && !video) continue;
    const ai = aiGeneratedReason({ channelTitle: channel?.title, channelDescription: channel?.description, videoTitle: video?.title,
      videoDescription: video?.description, tags: video?.tags, containsSyntheticMedia: video?.containsSyntheticMedia });
    if (ai) aiFlagged.push(a.name);
    if (channel) await db.prepare('UPDATE artists SET country_code = ?, ai_flag = ? WHERE id = ?').run(channel.country ?? '', ai, id);
    else await db.prepare('UPDATE artists SET ai_flag = ? WHERE id = ?').run(ai, id);
    checked++;
  }
  return { ok: true, checked, noChannel: artists.filter((a) => !channelOf.has(Number(a.id))).map((a) => a.name), aiFlagged };
}
