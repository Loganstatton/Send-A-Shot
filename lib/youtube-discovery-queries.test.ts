import { describe, expect, it } from 'vitest';

const { scanSearchQueries, DEFAULT_YOUTUBE_GENRES } = await import('./youtube-discovery');

describe('YouTube discovery searches', () => {
  it('searches every genre plainly and with the wording real releases use', () => {
    delete process.env.YOUTUBE_QUERY_SUFFIXES; delete process.env.YOUTUBE_SCAN_GENRES;
    const q = scanSearchQueries();
    const genres = Object.keys(DEFAULT_YOUTUBE_GENRES);
    expect(q).toHaveLength(genres.length * 3);                                   // 18 searches ≈ 1,800 of 10,000 daily units
    expect(q).toContainEqual(['pop', 'pop music']);
    expect(q).toContainEqual(['pop', 'pop music "official music video"']);
    expect(q).toContainEqual(['country', 'country music "official audio"']);
  });
  it('YOUTUBE_QUERY_SUFFIXES overrides the list; an empty entry is the plain search', () => {
    process.env.YOUTUBE_QUERY_SUFFIXES = '|lyric video';
    expect(scanSearchQueries([['pop', 'pop music']])).toEqual([['pop', 'pop music'], ['pop', 'pop music lyric video']]);
    delete process.env.YOUTUBE_QUERY_SUFFIXES;
  });
});
