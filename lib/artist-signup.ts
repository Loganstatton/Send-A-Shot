import { randomInt } from 'crypto';
import { getChannelAbout } from './youtube';

// Artists join NEXT themselves. An Artist application (lib/account-types.ts) gets a one-off code like NEXT-7K2QF9;
// the artist puts it in the bio of their YouTube channel or Instagram, which proves the account is really theirs.
// YouTube is checked automatically (one quota unit per channel); anything else a Scout checks by eye before
// approving. Approval then creates their NEXT stock from what they sent, owned by their account.

// The Artist Terms (app/terms/artists) a new Artist accepts. Change it whenever that text changes.
export const ARTIST_TERMS_VERSION = '2026-12-04';

// The planned artist share once paid Credits exist (not active: Artist Terms §7). Shown on the Artist dashboard.
export const ARTIST_EARNINGS_SHARE_PCT = 10;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I: it's typed by hand
export function makeVerificationCode(): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `NEXT-${s}`;
}

// The code counts wherever it appears in the bio, in any letter case, with or without the dash.
export function bioHasCode(bio: string, code: string): boolean {
  const squash = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return squash(bio).includes(squash(code));
}

const host = (url: string) => { try { return new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, ''); } catch { return ''; } };
export const isYoutubeUrl = (url: string) => ['youtube.com', 'youtu.be', 'music.youtube.com'].includes(host(url));
export const isInstagramUrl = (url: string) => host(url) === 'instagram.com';

// An application's links, sorted onto the artist's profile fields. The first link that isn't one of the known
// platforms becomes their website; the rest of the unknowns are dropped (they're still on the application).
export function artistLinkFields(links: string[]): Partial<Record<'instagram_url' | 'youtube_url' | 'tiktok_url' | 'spotify_url' | 'soundcloud_url' | 'website_url', string>> {
  const out: Partial<Record<'instagram_url' | 'youtube_url' | 'tiktok_url' | 'spotify_url' | 'soundcloud_url' | 'website_url', string>> = {};
  for (const url of links) {
    const h = host(url);
    const field = h === 'instagram.com' ? 'instagram_url'
      : isYoutubeUrl(url) ? 'youtube_url'
      : h === 'tiktok.com' ? 'tiktok_url'
      : h.endsWith('spotify.com') ? 'spotify_url'
      : h === 'soundcloud.com' ? 'soundcloud_url'
      : 'website_url';
    if (!out[field]) out[field] = url;
  }
  return out;
}

export type CodeCheck =
  | { status: 'found'; via: 'youtube'; channel: string }
  | { status: 'not_found'; note: string }
  | { status: 'cannot_check'; note: string };

// Looks for the code in the "About" text of each YouTube channel the artist linked.
export async function checkCodeOnYoutube(links: string[], code: string): Promise<CodeCheck> {
  const channels = links.filter(isYoutubeUrl).slice(0, 3);
  if (channels.length === 0) return { status: 'cannot_check', note: 'No YouTube channel linked — a Scout checks your other link by hand.' };
  let lastError = '';
  let read = 0;
  for (const url of channels) {
    const r = await getChannelAbout(url);
    if (!r.ok) { lastError = r.error; continue; }
    if (!r.data) continue;
    read++;
    if (bioHasCode(r.data.description, code) || bioHasCode(r.data.title, code)) return { status: 'found', via: 'youtube', channel: r.data.title || url };
  }
  if (read === 0 && lastError) return { status: 'cannot_check', note: 'We couldn’t reach YouTube just now — try again in a few minutes, or a Scout will check by hand.' };
  if (read === 0) return { status: 'not_found', note: 'We couldn’t find that YouTube channel. Check the link, or a Scout will check by hand.' };
  return { status: 'not_found', note: `${code} isn’t in your YouTube channel description yet. Changes can take a minute to show.` };
}
