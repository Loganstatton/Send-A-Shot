import { db } from './pg';

// An Artist's promo kit (app/next/my-artist/[id]): their own link to their NEXT page, a QR code and a story image
// for it, ready-made posts, and how many people their link brought in. Their link is their page with
// ?from=artist; proxy.ts remembers it for 30 days in a cookie holding only the artist's id, so a sign-up or a
// first buy that follows can be credited to the link. The artist only ever sees counts, never who.

export const ARTIST_LINK_PARAM = 'from';
export const ARTIST_LINK_VALUE = 'artist';
export const ARTIST_LINK_COOKIE = 'next_via_artist';
export const ARTIST_LINK_COOKIE_DAYS = 30;

// The first 10 backers of an artist are their founding backers: #1 GENESIS FOUNDER, #2–10 FOUNDING EDITION
// (lib/founding-card.ts). An artist's best hook is the spots that are left.
export const FOUNDING_EDITION_SPOTS = 10;
export const foundingSpotsLeft = (backersSoFar: number) => Math.max(0, FOUNDING_EDITION_SPOTS - backersSoFar);

export function appBaseUrl(fallbackOrigin?: string): string {
  return (process.env.APP_URL ?? fallbackOrigin ?? 'https://send-a-shot.onrender.com').replace(/\/+$/, '');
}
export function artistShareUrl(artistId: number, base = appBaseUrl()): string {
  return `${base}/next/artists/${artistId}?${ARTIST_LINK_PARAM}=${ARTIST_LINK_VALUE}`;
}

// The cookie's value, if it's a real artist id.
export function viaArtistFromCookie(value: string | undefined | null): number | null {
  if (!value || !/^\d{1,12}$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
// Read it from a raw Cookie header (API routes get the Request).
export function viaArtistFromCookieHeader(header: string | null): number | null {
  if (!header) return null;
  const m = header.split(/;\s*/).find((c) => c.startsWith(`${ARTIST_LINK_COOKIE}=`));
  return viaArtistFromCookie(m?.slice(ARTIST_LINK_COOKIE.length + 1));
}

// Ready-made posts. They follow the Artist Terms (§5): NEXT is a game played with virtual Credits, and nothing
// says or suggests anyone will make money or that the price will rise.
export function promoPosts(name: string, url: string, spotsLeft: number): { id: string; label: string; text: string }[] {
  const founding = spotsLeft > 0
    ? `The first ${FOUNDING_EDITION_SPOTS} people to back me get a Founding Edition card — ${spotsLeft} ${spotsLeft === 1 ? 'spot' : 'spots'} left.`
    : 'My first ten Founding Edition cards are gone — you can still back me.';
  return [
    { id: 'founding', label: 'Founding Edition', text: `I’m on NEXT 🔥 ${founding} It’s a free game played with virtual Credits — back me early: ${url}` },
    { id: 'release', label: 'With a new release', text: `New music is out, and I’m on NEXT now. Follow me there for updates and back me with free virtual Credits: ${url}` },
    { id: 'short', label: 'Short (bio / story)', text: `Back me on NEXT 👉 ${url}` },
  ];
}

export type ArtistLinkStats = { days: number; visits: number; signups: number; backers: number };

export async function getArtistLinkStats(artistId: number, days = 30): Promise<ArtistLinkStats> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const one = async (sql: string, ...p: unknown[]) => Number(((await db.prepare(sql).get(...p)) as { c: number }).c);
  const id = String(artistId);
  return {
    days,
    visits: await one(
      "SELECT COUNT(*) AS c FROM analytics_events WHERE event_type = 'artist_detail_opened' AND created_at >= ? AND metadata IS NOT NULL AND (metadata::jsonb ->> 'artistId') = ? AND (metadata::jsonb ->> 'viaArtistLink') = 'true'",
      since, id,
    ),
    signups: await one(
      "SELECT COUNT(*) AS c FROM analytics_events WHERE event_type = 'signup_completed' AND created_at >= ? AND metadata IS NOT NULL AND (metadata::jsonb ->> 'viaArtistId') = ?",
      since, id,
    ),
    backers: await one(
      "SELECT COUNT(DISTINCT user_id) AS c FROM analytics_events WHERE event_type = 'artist_link_backer' AND created_at >= ? AND metadata IS NOT NULL AND (metadata::jsonb ->> 'artistId') = ?",
      since, id,
    ),
  };
}
