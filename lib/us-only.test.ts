import { afterEach, describe, expect, it, vi } from 'vitest';

const { countryLabel, isUsOrUnknown } = await import('./us-only');
const { youtubeDiscoverySource } = await import('./youtube-discovery');
const { searchRecentMusicVideos } = await import('./youtube');
const { createArtist, db } = await import('./db');
const { checkListedCountries, getNextRoster } = await import('./next-roster');

// A stand-in for the YouTube Data API: three artist channels — one says US, one Great Britain, one says nothing.
const CHANNELS: Record<string, { title: string; country?: string; description?: string }> = {
  UCus: { title: 'Jane Rivers', country: 'US' },
  UCgb: { title: 'Tom Hale', country: 'GB' },
  UCnone: { title: 'Ana Lima' },
  UCai: { title: 'Hollow Creek Outlaws', country: 'US', description: 'Outlaw country songs made with AI. New track every day!' },
};
function fakeYoutube(seen: URL[]) {
  return vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    seen.push(url);
    const path = url.pathname.replace('/youtube/v3', '');
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (path === '/search') {
      return json({ items: Object.entries(CHANNELS).map(([id, c], i) => ({
        id: { videoId: `vid${id}` }, snippet: { channelId: id, channelTitle: c.title, title: `${c.title} - Song ${i} (Official Music Video)`, publishedAt: new Date().toISOString() },
      })) });
    }
    if (path === '/videos') {
      const ids = (url.searchParams.get('id') ?? '').split(',');
      return json({ items: ids.map((id) => ({ id, statistics: { viewCount: '40000', likeCount: '2000', commentCount: '150' }, snippet: { channelId: id.replace(/^vid/, '') } })) });
    }
    if (path === '/channels') {
      const ids = (url.searchParams.get('id') ?? '').split(',');
      return json({ items: ids.filter((id) => CHANNELS[id]).map((id) => ({
        id, statistics: { subscriberCount: '12000', viewCount: '900000' }, snippet: { title: CHANNELS[id].title, description: CHANNELS[id].description ?? '', ...(CHANNELS[id].country ? { country: CHANNELS[id].country } : {}) },
      })) });
    }
    if (path === '/commentThreads') return json({ items: [] });
    return new Response('{}', { status: 404 });
  });
}

afterEach(() => { vi.unstubAllGlobals(); delete process.env.YOUTUBE_API_KEY; delete process.env.YOUTUBE_SCAN_GENRES; });

describe('US only', () => {
  it('lets through a US channel or one that doesn\'t say; leaves out any other country', () => {
    expect(isUsOrUnknown('US')).toBe(true);
    expect(isUsOrUnknown('us')).toBe(true);
    expect(isUsOrUnknown('')).toBe(true);
    expect(isUsOrUnknown(undefined)).toBe(true);
    expect(isUsOrUnknown('GB')).toBe(false);
    expect(isUsOrUnknown('NG')).toBe(false);
    expect(countryLabel('GB')).toBe('United Kingdom');
    expect(countryLabel('')).toBe('Not listed');
    expect(countryLabel(null)).toBe('Not checked');
  });

  it('the search asks YouTube for US results in English', async () => {
    const seen: URL[] = [];
    process.env.YOUTUBE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', fakeYoutube(seen));
    await searchRecentMusicVideos('pop music', { publishedAfter: new Date(0).toISOString(), maxResults: 10 });
    const search = seen.find((u) => u.pathname.endsWith('/search'))!;
    expect(search.searchParams.get('regionCode')).toBe('US');
    expect(search.searchParams.get('relevanceLanguage')).toBe('en');
  });

  it('the daily scan skips a channel from another country and records the country of the rest', async () => {
    const seen: URL[] = [];
    process.env.YOUTUBE_API_KEY = 'test-key';
    process.env.YOUTUBE_SCAN_GENRES = 'pop';
    vi.stubGlobal('fetch', fakeYoutube(seen));
    const out = await youtubeDiscoverySource.scan({ soundchartsUuids: new Set(), youtubeChannelIds: new Set(), names: new Set() } as never);
    const byChannel = Object.fromEntries(out.candidates.map((c) => [c.yt_channel_id, c]));
    expect(Object.keys(byChannel).sort()).toEqual(['UCnone', 'UCus']);
    expect(byChannel.UCus.yt_channel_country).toBe('US');
    expect(byChannel.UCnone.yt_channel_country).toBe('');
    expect(out.rejectionBreakdown?.outsideUs).toBe(1);
    expect(out.rejectionBreakdown?.aiGenerated).toBe(1);   // UCai says "made with AI" in its description
    expect(seen.find((u) => u.pathname.endsWith('/channels'))!.searchParams.get('part')).toContain('snippet');
  });

  it('the roster check finds each listed artist\'s channel (from their video) and stores its country', async () => {
    process.env.YOUTUBE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', fakeYoutube([]));
    const mk = (name: string, video: string | null) => createArtist({ name, genre: 'Pop', featured_video_id: video ?? undefined, music_talent: 6, growth_velocity: 6,
      engagement_quality: 6, original_song_response: 6, brand_personality: 6, content_consistency: 6, commercial_potential: 6, professionalism: 6 } as never);
    const us = await mk('US Act', 'vidUCus');
    const gb = await mk('UK Act', 'vidUCgb');
    const none = await mk('Quiet Act', 'vidUCnone');
    const novideo = await mk('No Video Act', null);
    const ai = await mk('Hollow Creek Outlaws', 'vidUCai');
    const r = await checkListedCountries();
    expect(r.ok && r.checked).toBe(4);
    expect(r.ok && r.aiFlagged).toEqual(['Hollow Creek Outlaws']);
    expect(r.ok && r.noChannel).toContain('No Video Act');
    const roster = new Map((await getNextRoster()).map((x) => [x.id, x.country]));
    expect(roster.get(us.id)).toBe('US');
    expect(roster.get(gb.id)).toBe('GB');
    expect(roster.get(none.id)).toBe('');
    expect(roster.get(novideo.id)).toBeNull();
    const flags = new Map((await getNextRoster()).map((x) => [x.id, x.aiFlag]));
    expect(flags.get(ai.id)).toMatch(/channel description/);
    expect(flags.get(us.id)).toBeNull();
    void db;
  });
});

describe('Smaller scans and the quota guard', () => {
  it('a scan can be limited to some genres, and estimates its quota so it never starts what it can\'t finish', async () => {
    const { estimatedScanQuota, pickScanGenres } = await import('./youtube-discovery');
    expect(pickScanGenres(['rnb', 'country', 'nope']).map(([k]) => k)).toEqual(['rnb', 'country']);
    expect(pickScanGenres(['nope']).length).toBe(6);   // nothing valid: every genre
    expect(estimatedScanQuota(pickScanGenres(['rnb', 'country']))).toBe(2 * 3 * 100 + 70);
    // the US local-scene searches: filed under a real genre, with the city in the search text
    const scenes = pickScanGenres(['scenes']);
    expect(scenes.length).toBe(9);
    expect(scenes).toContainEqual(['country', 'nashville singer songwriter new song']);
    expect(estimatedScanQuota(scenes)).toBe(9 * 3 * 100 + 70);
    expect(estimatedScanQuota()).toBe(6 * 3 * 100 + 70);
    const seen: URL[] = [];
    process.env.YOUTUBE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', fakeYoutube(seen));
    await youtubeDiscoverySource.scan({ soundchartsUuids: new Set(), youtubeChannelIds: new Set(), names: new Set() } as never, { genres: ['country'] });
    const searches = seen.filter((u) => u.pathname.endsWith('/search')).map((u) => u.searchParams.get('q'));
    expect(searches).toHaveLength(3);
    expect(searches.every((q) => q?.startsWith('country music'))).toBe(true);
  });
});
