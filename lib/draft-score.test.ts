import { describe, expect, it } from 'vitest';

const { draftScore, parseRatings } = await import('./draft-score');
const { approveDiscoveryCandidate, createUser, getArtist, getDiscoveryCandidates, insertDiscoveryCandidate, getArtistLog } = await import('./db') as any;
const { breakoutScore } = await import('./scoring');

const base = { id: 1, source: 'youtube', name: 'Draft Artist', flagged_reason: 'x', status: 'new', discovered_at: new Date().toISOString() } as any;

describe('draft NEXT Score for a discovery candidate', () => {
  it('reads four factors from YouTube data, with the reason, and leaves four for a person', () => {
    const d = draftScore({ ...base, yt_views_per_subscriber: 1.6, yt_like_rate: 0.052, yt_comment_rate: 0.006, yt_hype_comment_rate: 0.35,
      yt_comments_analyzed: 20, yt_views_per_day: 4_000, yt_channel_subscriber_count: 12_000 });
    expect(d.dataFactors).toBe(4);
    expect(d.ratings).toMatchObject({ growth_velocity: 8, engagement_quality: 9, original_song_response: 8, commercial_potential: 5 });
    expect(d.ratings).toMatchObject({ music_talent: 5, brand_personality: 5, content_consistency: 5, professionalism: 5 });
    expect(d.basis.music_talent.from).toBe('listen');
    expect(d.basis.growth_velocity).toMatchObject({ from: 'data' });
    expect(d.basis.growth_velocity.reason).toMatch(/1\.60× the channel's subscribers/);
    expect(d.basis.engagement_quality.reason).toMatch(/5\.2% of viewers liked it/);
    expect(d.score).toBe(breakoutScore(d.ratings));
  });
  it('a weak release drafts low, a fan submission with no data drafts all-neutral', () => {
    const weak = draftScore({ ...base, yt_views_per_subscriber: 0.05, yt_like_rate: 0.004, yt_views_per_day: 40, yt_channel_subscriber_count: 900 });
    expect(weak.ratings).toMatchObject({ growth_velocity: 3, engagement_quality: 3, original_song_response: 3, commercial_potential: 3 });
    const none = draftScore({ ...base, source: 'public_submission' });
    expect(none.dataFactors).toBe(0);
    expect(Object.values(none.ratings).every((v) => v === 5)).toBe(true);
    expect(none.score).toBe(50);
  });
  it('ratings from the approval form: all eight, whole numbers 0–10', () => {
    const all = { music_talent: 7.4, growth_velocity: 8, engagement_quality: 9, original_song_response: 8, brand_personality: 6, content_consistency: 5, commercial_potential: 5, professionalism: 7 };
    expect(parseRatings(all)).toMatchObject({ music_talent: 7 });
    expect(parseRatings({ ...all, professionalism: undefined })).toBeNull();
    expect(parseRatings({ ...all, music_talent: 11 })).toBeNull();
    expect(parseRatings(null)).toBeNull();
  });
  it('approving with the reviewer\'s ratings puts exactly those on the artist and logs it', async () => {
    const scout = await createUser({ name: 'Draft Scout', email: 'draft-scout@example.com', password_hash: 'x' });
    await insertDiscoveryCandidate({ source: 'youtube', name: 'Rated On Approval', yt_channel_id: 'chan-draft-1', flagged_reason: 'test' });
    const cand = (await getDiscoveryCandidates('new')).find((c: any) => c.yt_channel_id === 'chan-draft-1');
    const ratings = { music_talent: 8, growth_velocity: 7, engagement_quality: 6, original_song_response: 7, brand_personality: 6, content_consistency: 5, commercial_potential: 4, professionalism: 6 };
    const artist = await approveDiscoveryCandidate(cand.id, { id: scout.id, name: scout.name }, ratings);
    expect(await getArtist(artist.id)).toMatchObject(ratings);
    expect(breakoutScore(await getArtist(artist.id))).toBe(breakoutScore(ratings));
    const log = await getArtistLog(artist.id);
    expect(log.some((e: any) => /Rated by Draft Scout on approval/.test(e.message))).toBe(true);
  });
});

describe('approving from data only', () => {
  it('marks the score as a data draft until a Scout saves the ratings', async () => {
    const { updateArtist } = await import('./db') as any;
    const scout = await createUser({ name: 'Data Scout', email: 'data-scout@example.com', password_hash: 'x' });
    await insertDiscoveryCandidate({ source: 'youtube', name: 'Data Only Artist', yt_channel_id: 'chan-data-1', flagged_reason: 'test' });
    const cand = (await getDiscoveryCandidates('new')).find((c: any) => c.yt_channel_id === 'chan-data-1');
    const ratings = { music_talent: 5, growth_velocity: 7, engagement_quality: 6, original_song_response: 7, brand_personality: 5, content_consistency: 5, commercial_potential: 4, professionalism: 5 };
    const artist = await approveDiscoveryCandidate(cand.id, { id: scout.id, name: scout.name }, ratings, { dataOnly: true });
    expect((await getArtist(artist.id)).score_source).toBe('data_draft');
    expect((await getArtistLog(artist.id)).some((e: any) => /before a Scout listened/.test(e.message))).toBe(true);
    await updateArtist(artist.id, { bio: 'just a bio edit' }, { id: scout.id, name: scout.name });
    expect((await getArtist(artist.id)).score_source).toBe('data_draft');               // not a rating save
    await updateArtist(artist.id, { ...ratings, music_talent: 8 }, null);               // an automated sync, no person
    expect((await getArtist(artist.id)).score_source).toBe('data_draft');
    await updateArtist(artist.id, { ...ratings, music_talent: 8 }, { id: scout.id, name: scout.name });
    expect((await getArtist(artist.id)).score_source).toBeNull();                       // a Scout rated them
  });
});
