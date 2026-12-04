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

describe('non-artist channel filter (names from the production queue, Dec 2026)', async () => {
  const { looksLikeNonArtistChannel, MAX_CHANNEL_SUBSCRIBERS } = await import('./youtube-momentum');
  it('catches every label, compilation, lyrics, "hits", media, festival and AI channel that was passed by hand', () => {
    const junk = ['All Music Label', 'English Music Channel 007', "Onka's Country Music", 'Jack Hit', 'King Rush Productions', 'RemaFanz.4M.30minutes',
      'JM Creations', 'Mezo Mind Music', 'Kevin Gates Hits', 'TJ HyperMusic', 'viralbeatAI', 'CATWOLF AI', 'Chillvibez Seduction', 'ROCK & ROAR FESTIVAL',
      '𝑿𝒚𝒏𝑳𝒚𝒓𝒊𝒄𝒔', 'JanisBlue Media'];
    for (const n of junk) expect(looksLikeNonArtistChannel(n), n).toBe(true);
  });
  it('lets through the names that may be real artists', () => {
    const maybeArtists = ['Auvin Virel', 'Deep Nyvum', 'MTEMI AFRIKA', 'Ava Sinclair', 'Kevin World', 'Silver Tape', 'THE PILL', 'KYLLRA', 'Banditdamack',
      'ZYRRA', 'Hillbilly Hellfire', 'BLACKFANG', 'HIMX SOUL', 'Cary Parsons', 'AMORIA', 'Aural Horizon', 'Kai Rivers', 'Aiden Lake'];
    for (const n of maybeArtists) expect(looksLikeNonArtistChannel(n), n).toBe(false);
  });
  it('the subscriber ceiling is 50K', () => { expect(MAX_CHANNEL_SUBSCRIBERS).toBe(50_000); });
});

describe('fan pages and repost channels (Dec 4 queue: an AC/DC fan page, a "vault", a Mexican repost channel)', async () => {
  const { looksLikeNonArtistChannel, looksLikeSomeoneElsesSong } = await import('./youtube-momentum');
  it('catches vault, archive, fan page and repost channel names', () => {
    for (const n of ['TG Vault', 'URBAN MUZON', 'Rock Archive', 'ACDC Fanpage', 'Muzik Zone']) expect(looksLikeNonArtistChannel(n), n).toBe(true);
  });
  it('catches a channel uploading someone else\'s song', () => {
    expect(looksLikeSomeoneElsesSong('Woldnative', 'AC/DC - Thunderstruck (Official Video)')).toBe(true);
    expect(looksLikeSomeoneElsesSong('Rock Daily', 'Metallica – Enter Sandman')).toBe(true);
    expect(looksLikeSomeoneElsesSong('Some Uploads', 'Peso Pluma | Ella Baila Sola')).toBe(true);
  });
  it('keeps an artist\'s own upload', () => {
    expect(looksLikeSomeoneElsesSong('GrantKnoche', 'Grant Knoche - Ordinary (Official Music Video)')).toBe(false);
    expect(looksLikeSomeoneElsesSong('Kevin World', 'Kevin World & JESXY - Night Drive')).toBe(false);
    expect(looksLikeSomeoneElsesSong('Kevin World', 'Night Drive (feat. Kevin World) - Remix')).toBe(false);
    expect(looksLikeSomeoneElsesSong('Ava Sinclair', 'Ava Sinclair Music - Golden')).toBe(false);
    expect(looksLikeSomeoneElsesSong('Cary Parsons', 'Hometown (Official Music Video)')).toBe(false);
    expect(looksLikeSomeoneElsesSong('Shakey Graves VEVO', 'Shakey Graves - Roll The Bones')).toBe(false);
  });
});
