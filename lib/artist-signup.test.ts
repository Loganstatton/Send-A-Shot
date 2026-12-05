import { afterEach, describe, expect, it, vi } from 'vitest';

const { createUser, db, getArtist, getUserById } = await import('./db');
const { applyForAccountType, checkApplicationCode, getApplication, reviewApplication, validateArtistApplication, CODE_CHECK_COOLDOWN_MS } = await import('./account-types');
const { ARTIST_TERMS_VERSION, artistLinkFields, bioHasCode, checkCodeOnYoutube, isYoutubeUrl, makeVerificationCode } = await import('./artist-signup');

// A stand-in YouTube: channels.list by handle returns a channel whose description is `bio`.
let bio = '';
let calls = 0;
function fakeYoutube() {
  return vi.fn(async (input: string | URL) => {
    calls++;
    const url = new URL(String(input));
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.pathname.endsWith('/channels')) {
      if (url.searchParams.get('forHandle') === '@nobody') return json({ items: [] });
      return json({ items: [{ id: 'UCtest', snippet: { title: 'Lena Vale', description: bio } }] });
    }
    return json({ items: [] });
  });
}
afterEach(() => { vi.unstubAllGlobals(); delete process.env.YOUTUBE_API_KEY; bio = ''; });

let seq = 0;
const newPlayer = async () => {
  seq++;
  return createUser({ name: `Signup Artist ${seq}`, email: `signup-artist-${seq}@example.com`, password_hash: 'h', accountType: null });
};
const adminUser = await createUser({ name: 'Signup Admin', email: 'signup-admin@example.com', password_hash: 'h' });
await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminUser.id);
const admin = { id: adminUser.id, name: 'Signup Admin' };
async function apply(links = ['instagram.com/lenavale', 'youtube.com/@lenavale']) {
  const u = await newPlayer();
  const v = await validateArtistApplication({ stageName: `Lena Vale ${seq}`, genre: 'Alt R&B', links, bio: 'Late-night R&B.', topSongUrl: 'open.spotify.com/track/x', noAi: true, termsAccepted: true });
  if (!v.ok) throw new Error(v.error);
  const r = await applyForAccountType(u.id, 'artist', v.value);
  if (!r.ok) throw new Error(r.error);
  return { user: u, id: r.applicationId, code: r.verificationCode! };
}

describe('Artist sign-up — the bio code', () => {
  it('codes look like NEXT-XXXXXX, without look-alike characters', () => {
    for (let i = 0; i < 50; i++) expect(makeVerificationCode()).toMatch(/^NEXT-[A-HJ-NP-Z2-9]{6}$/);
  });
  it('the code counts anywhere in the bio, in any case, with or without the dash', () => {
    expect(bioHasCode('Singer from Detroit. next-7k2qf9 ✨', 'NEXT-7K2QF9')).toBe(true);
    expect(bioHasCode('NEXT 7K2QF9', 'NEXT-7K2QF9')).toBe(true);
    expect(bioHasCode('NEXT-7K2QF8', 'NEXT-7K2QF9')).toBe(false);
  });
  it('an application gets a code and records the Artist Terms version', async () => {
    const { id, code } = await apply();
    const app = (await getApplication(id))!;
    expect(app.verification_code).toBe(code);
    expect(app.artist_terms_version).toBe(ARTIST_TERMS_VERSION);
    expect(app.artist_terms_accepted_at).toBeTruthy();
    expect(app.verified_at).toBeNull();
  });
  it('found on YouTube → verified; not there → a note, and no re-check within the cooldown', async () => {
    process.env.YOUTUBE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', fakeYoutube());
    const { id, code } = await apply();
    bio = 'Late-night R&B.';
    const t0 = new Date();
    const miss = await checkApplicationCode(id, t0);
    expect(miss.ok && miss.verified).toBe(false);
    expect(miss.ok && miss.check?.status).toBe('not_found');
    const again = await checkApplicationCode(id, new Date(t0.getTime() + 1000));
    expect(again.ok ? 0 : again.status).toBe(429);
    bio = `Late-night R&B. ${code}`;
    const hit = await checkApplicationCode(id, new Date(t0.getTime() + CODE_CHECK_COOLDOWN_MS + 1));
    expect(hit.ok && hit.verified).toBe(true);
    const app = (await getApplication(id))!;
    expect(app.verified_via).toBe('youtube');
    expect(app.verified_at).toBeTruthy();
  });
  it('with no YouTube link it says a Scout checks by hand, and spends no quota', async () => {
    process.env.YOUTUBE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', fakeYoutube());
    calls = 0;
    const r = await checkCodeOnYoutube(['https://instagram.com/lenavale'], 'NEXT-AAAAAA');
    expect(r.status).toBe('cannot_check');
    expect(calls).toBe(0);
  });
});

describe('Artist sign-up — approval', () => {
  it('can’t approve until the code has been seen', async () => {
    const { id } = await apply();
    const r = await reviewApplication(id, 'approved', admin, { createListing: true });
    expect(r.ok ? '' : r.error).toMatch(/in their bio first/);
    expect((await getApplication(id))!.status).toBe('pending');
  });
  it('approval creates their NEXT stock from the application, owned by them, with neutral ratings', async () => {
    const { user, id } = await apply(['instagram.com/lenavale', 'youtube.com/@lenavale', 'lenavale.com']);
    const r = await reviewApplication(id, 'approved', admin, { codeSeen: true, createListing: true });
    expect(r.ok).toBe(true);
    const app = (await getApplication(id))!;
    expect(app.verified_via).toBe('staff');
    const artist = (await getArtist(app.artist_id!))!;
    expect(artist.name).toBe((app.answers as { stageName: string }).stageName);
    expect(Number(artist.claimed_by_user_id)).toBe(user.id);
    expect(artist.score_source).toBe('artist_signup');
    expect(artist.instagram_url).toBe('https://instagram.com/lenavale');
    expect(artist.youtube_url).toBe('https://youtube.com/@lenavale');
    expect(artist.website_url).toBe('https://lenavale.com/');
    expect(artist.top_song_url).toBe('https://open.spotify.com/track/x');
    expect(artist.music_talent).toBe(5);
    expect(artist.stage).not.toBe('passed');
    expect((await getUserById(user.id))!.account_status).toBe('approved');
  });
  it('a code already found on YouTube needs no tick', async () => {
    process.env.YOUTUBE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', fakeYoutube());
    const { id, code } = await apply();
    bio = code;
    await checkApplicationCode(id);
    expect((await reviewApplication(id, 'approved', admin, { createListing: true })).ok).toBe(true);
  });
  it('turning down doesn’t need the code and creates nothing', async () => {
    const before = Number(((await db.prepare('SELECT COUNT(*) AS c FROM artists').get()) as { c: number }).c);
    const { id } = await apply();
    expect((await reviewApplication(id, 'rejected', admin, { createListing: true })).ok).toBe(true);
    expect(Number(((await db.prepare('SELECT COUNT(*) AS c FROM artists').get()) as { c: number }).c)).toBe(before);
  });
});

describe('Artist sign-up — links', () => {
  it('sorts links onto the profile fields', () => {
    expect(artistLinkFields(['https://www.tiktok.com/@x', 'https://open.spotify.com/artist/1', 'https://soundcloud.com/x', 'https://m.youtube.com/@x', 'https://example.com', 'https://second.example.com']))
      .toEqual({ tiktok_url: 'https://www.tiktok.com/@x', spotify_url: 'https://open.spotify.com/artist/1', soundcloud_url: 'https://soundcloud.com/x', youtube_url: 'https://m.youtube.com/@x', website_url: 'https://example.com' });
    expect(isYoutubeUrl('https://youtu.be/abc')).toBe(true);
    expect(isYoutubeUrl('https://notyoutube.com/x')).toBe(false);
  });
});
