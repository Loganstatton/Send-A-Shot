import { db } from './pg';
import type { Artist } from './types';

// Which artists are on NEXT. Two things must both hold:
//   - stage isn't 'passed' (an artist's own opt-out, or hidden from Admin → NEXT roster), and
//   - artists.next_listed: false for an artist retired from NEXT (lib/artist-retirement.ts), and for artists a
//     Scout adds or approves from a scan while "Only artists who join NEXT" is on (the artist-first model: NEXT lists
//     only artists who signed up and accepted the Artist Terms). Scout keeps working with them either way.
// Scout's own pages (roster, screener, follow-ups) go by stage alone.

export const NEXT_LISTED_SQL = (t = 'artists') => `(${t}.stage <> 'passed' AND ${t}.next_listed)`;
export const isListedOnNext = (a: Pick<Artist, 'stage' | 'next_listed'>) => a.stage !== 'passed' && a.next_listed !== false;

const SETTING = 'next_signup_only';
export async function signupOnlyListing(): Promise<boolean> {
  const row = (await db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING)) as { value: string } | undefined;
  return row?.value === 'on';
}
export async function setSignupOnlyListing(on: boolean): Promise<void> {
  await db.prepare('INSERT INTO app_settings (key, value, created_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value RETURNING key')
    .run(SETTING, on ? 'on' : 'off', new Date().toISOString());
}
// Called right after a Scout creates an artist (Scout CRM or a scan approval): keep it off NEXT when the setting is on.
export async function applyListingPolicyToNewArtist(artistId: number): Promise<void> {
  if (await signupOnlyListing()) await db.prepare('UPDATE artists SET next_listed = FALSE WHERE id = ?').run(artistId);
}
