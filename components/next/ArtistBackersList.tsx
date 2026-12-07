import Link from 'next/link';
import ArtistAvatar from '@/components/ArtistAvatar';
import { LocalDateTime } from '@/components/LocalTime';
import type { ArtistBacker } from '@/lib/artist-backers';

const SHOWN = 25;

// The Artist dashboard's "Your backers": everyone who has backed this artist, in the order they found them
// (lib/artist-backers.ts). Backer #1 is the first person who ever backed them.
export default function ArtistBackersList({ backers, total, stillBacking }: { backers: ArtistBacker[]; total: number; stillBacking: number }) {
  const row = (b: ArtistBacker) => (
    <li key={b.rank} className="flex items-center gap-3 py-2.5" data-testid={`backer-${b.rank}`}
      style={{ borderTop: '1px solid var(--border-soft)' }}>
      <span className="num w-10 shrink-0 text-right font-bold" style={{ color: b.foundingEdition ? 'var(--gold)' : 'var(--text-muted)' }}>#{b.rank}</span>
      <ArtistAvatar name={b.name} photoUrl={b.avatarUrl ?? undefined} size="sm" />
      <div className="min-w-0 flex-1">
        {b.userId != null ? (
          <Link href={`/next/profile/${b.userId}`} className="font-semibold hover:underline truncate block">{b.name}</Link>
        ) : (
          <span className="font-semibold block" style={{ color: 'var(--text-faint)' }}>{b.name}</span>
        )}
        <span className="text-xs" style={{ color: 'var(--text-faint)' }}>Backed you <LocalDateTime iso={b.backedAt} dateOnly /></span>
      </div>
      {b.foundingEdition && (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0" style={{ color: 'var(--gold)', border: '1px solid var(--gold-line)' }}>
          Founding Edition
        </span>
      )}
    </li>
  );
  return (
    <section aria-labelledby="your-backers" className="next-card p-6 flex flex-col gap-3" data-testid="your-backers">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 id="your-backers" className="font-display font-bold text-lg m-0">Your backers</h2>
        {total > 0 && (
          <span className="text-sm" style={{ color: 'var(--text-muted)' }} data-testid="backers-summary">
            {total.toLocaleString()} {total === 1 ? 'person has' : 'people have'} backed you · {stillBacking.toLocaleString()} still backing
          </span>
        )}
      </div>
      {total === 0 ? (
        <p className="m-0 text-sm" style={{ color: 'var(--text-muted)' }}>
          Nobody has backed you yet. Share your link (above): your first backer will be #1 here, for good.
        </p>
      ) : (
        <>
          <p className="m-0 text-xs" style={{ color: 'var(--text-faint)' }}>
            In the order they found you, first backer at the top. A backer number never changes, even if they sell.
          </p>
          <ol className="list-none m-0 p-0" aria-label="Backers, first to most recent">
            {backers.slice(0, SHOWN).map(row)}
          </ol>
          {backers.length > SHOWN && (
            <details>
              <summary className="cursor-pointer text-sm font-semibold py-2">Show all {backers.length.toLocaleString()}</summary>
              <ol className="list-none m-0 p-0" start={SHOWN + 1} aria-label="More backers">
                {backers.slice(SHOWN).map(row)}
              </ol>
            </details>
          )}
          {total > backers.length && (
            <p className="m-0 text-xs" style={{ color: 'var(--text-faint)' }}>Showing the first {backers.length.toLocaleString()} of {total.toLocaleString()}.</p>
          )}
        </>
      )}
    </section>
  );
}
