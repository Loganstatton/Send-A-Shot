import { describe, expect, it } from 'vitest';
import { artistShareUrl, foundingSpotsLeft, promoPosts, viaArtistFromCookie, viaArtistFromCookieHeader, FOUNDING_EDITION_SPOTS } from './artist-promo';
import { fetchPhotoDataUrl } from './promo-image';

describe('Artist promo kit', () => {
  it('the share link is their page with ?from=artist', () => {
    expect(artistShareUrl(42, 'https://send-a-shot.onrender.com')).toBe('https://send-a-shot.onrender.com/next/artists/42?from=artist');
  });
  it('Founding Edition spots count down from 10 and stop at 0', () => {
    expect(FOUNDING_EDITION_SPOTS).toBe(10);
    expect(foundingSpotsLeft(0)).toBe(10);
    expect(foundingSpotsLeft(3)).toBe(7);
    expect(foundingSpotsLeft(25)).toBe(0);
  });
  it('the link cookie only ever holds a positive artist id', () => {
    expect(viaArtistFromCookie('17')).toBe(17);
    for (const bad of ['', '0', '-3', '1.5', 'abc', '1;DROP', '9999999999999']) expect(viaArtistFromCookie(bad)).toBeNull();
    expect(viaArtistFromCookieHeader('scout_session=x; next_via_artist=8; other=1')).toBe(8);
    expect(viaArtistFromCookieHeader('next_via_artistX=8')).toBeNull();
    expect(viaArtistFromCookieHeader(null)).toBeNull();
  });
  it('ready-made posts carry the link, say it’s a free game, and never promise money or a rising price (Artist Terms §5)', () => {
    const url = 'https://send-a-shot.onrender.com/next/artists/42?from=artist';
    for (const left of [10, 1, 0]) {
      const posts = promoPosts('Lena Vale', url, left);
      expect(posts.length).toBeGreaterThanOrEqual(3);
      for (const p of posts) {
        expect(p.text).toContain(url);
        expect(p.text).not.toMatch(/profit|invest|returns?\b|earn|money|price will|go(es)? up|moon|guarantee|cash/i);
      }
      expect(posts.find((p) => p.id === 'founding')!.text).toMatch(/free game played with virtual Credits/);
    }
    expect(promoPosts('X', url, 1)[0].text).toMatch(/1 spot left/);
    expect(promoPosts('X', url, 0)[0].text).toMatch(/gone/);
  });
});

describe('Story image — fetching the artist’s photo safely', () => {
  it('refuses anything that isn’t a public https image', async () => {
    for (const url of [null, '', 'http://example.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://10.0.0.5/a.jpg', 'https://[::1]/a.jpg',
      'https://localhost/a.jpg', 'https://db.internal/a.jpg', 'ftp://example.com/a.jpg', 'javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=']) {
      expect(await fetchPhotoDataUrl(url)).toBeNull();
    }
  });
  it('passes a small png/jpeg data URL straight through', async () => {
    const d = 'data:image/png;base64,iVBORw0KGgo=';
    expect(await fetchPhotoDataUrl(d)).toBe(d);
  });
});
