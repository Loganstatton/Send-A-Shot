// What a Founding Believer card shows (components/next/FoundingCard.tsx) — the design from the commercial: the
// wordmark and serial, the artist's photo in an ember frame, the edition pill, the artist, BACKER #N, who and when,
// the price and the backer count, and the promise that it's permanent. Built only from the player's own record
// (next_founding_believers), the artist's public projection and the player's display name.
import { getFoundingBelieverCountForArtist, getFoundingBelieverRecord, getNextArtist } from './db';
import { getArtistAvatarUrl } from './artist-image';
import { foundingBelieverSerial } from './founding-believer';

export type FoundingCardData = {
  artistId: number;
  artistName: string;
  photoUrl: string | null;
  rank: number;
  pill: string;          // GENESIS FOUNDER · FOUNDING EDITION · EARLY ACCESS · FIRST WAVE
  title: string;         // FOUNDING BELIEVER · EARLY BELIEVER · FIRST WAVE BACKER
  serial: string;
  locked: string;        // DEC 3, 2026
  priceCents: number;
  backers: number;
  playerName: string;
};

export function cardLabels(rank: number): { pill: string; title: string } {
  if (rank === 1) return { pill: 'GENESIS FOUNDER', title: 'FOUNDING BELIEVER' };
  if (rank <= 10) return { pill: 'FOUNDING EDITION', title: 'FOUNDING BELIEVER' };
  if (rank <= 50) return { pill: 'EARLY ACCESS', title: 'EARLY BELIEVER' };
  return { pill: 'FIRST WAVE', title: 'FIRST WAVE BACKER' };
}

export function lockedLabel(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
}

export async function getFoundingCard(userId: number, playerName: string, artistId: number): Promise<FoundingCardData | null> {
  const record = await getFoundingBelieverRecord(userId, artistId);
  const row = await getNextArtist(artistId);
  if (!record || !row) return null;
  const { artist } = row;
  return {
    artistId,
    artistName: artist.name,
    photoUrl: getArtistAvatarUrl(artist) ?? null,
    rank: record.discovery_rank,
    ...cardLabels(record.discovery_rank),
    serial: foundingBelieverSerial(artist.name, record.discovery_rank),
    locked: lockedLabel(record.purchased_at),
    priceCents: record.next_price_cents,
    backers: await getFoundingBelieverCountForArtist(artistId),
    playerName,
  };
}

