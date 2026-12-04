import Link from 'next/link';
import { NextMarketRow } from '@/lib/types';
import { formatCents, formatPct, pctTone, toneColor } from '@/lib/format';
import { getArtistAvatarUrl } from '@/lib/artist-image';
import ArtistAvatar from '@/components/ArtistAvatar';
import PriceSparkline from '@/components/next/PriceSparkline';

// One artist as a compact list row — Discover's layout on a phone (the cards are for wider screens). Photo, name,
// genre and NEXT Score on the left; a small price line and the price with its change on the right, like a stock
// app's watchlist. The whole row opens the artist page.
export default function ArtistRow({ row }: { row: NextMarketRow }) {
  const { artist, score, priceCents, priceHistory } = row;
  const first = priceHistory[0]?.price_cents ?? priceCents;
  const changePct = first !== 0 ? ((priceCents - first) / first) * 100 : 0;
  const color = toneColor(pctTone(changePct));
  return (
    <Link
      href={`/next/artists/${artist.id}`}
      data-testid="artist-row"
      className="flex items-center gap-3 px-2 py-2.5 rounded-xl active:bg-[var(--surface)]"
    >
      <ArtistAvatar name={artist.name} photoUrl={getArtistAvatarUrl(artist)} size="sm" />
      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
        <span className="font-semibold text-[15px] truncate">{artist.name}</span>
        <span className="text-[12.5px] truncate" style={{ color: 'var(--text-muted)' }}>
          {artist.genre ? `${artist.genre} · ` : ''}Score <span className="num" style={{ color: 'var(--text)' }}>{score.toFixed(0)}</span>
        </span>
      </span>
      {priceHistory.length > 1 && (
        <span className="w-[54px] shrink-0" aria-hidden="true">
          <PriceSparkline points={priceHistory.map((p) => p.price_cents)} className="w-[54px] h-[24px]" />
        </span>
      )}
      <span className="w-[76px] shrink-0 flex flex-col items-end gap-0.5">
        <span className="num font-semibold text-[15px]">{formatCents(priceCents)}</span>
        <span className="num text-[12.5px]" style={{ color }}>{formatPct(changePct)}</span>
      </span>
    </Link>
  );
}
