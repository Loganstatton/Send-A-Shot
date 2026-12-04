import Link from 'next/link';
import { SCOUT_NAV, type ScoutCounts } from '@/lib/scout-nav';

// The top of SCOUT's Today page: every queue that waits on a person, with how many are waiting. Ones with
// something in them come first and stand out; empty ones stay visible (greyed) so you can see they're clear.
export default function NeedsYou({ counts, isAdmin }: { counts: ScoutCounts; isAdmin: boolean }) {
  const queues = SCOUT_NAV.flatMap((g) => g.items).filter((i) => i.badge && i.badge !== 'errors' && (isAdmin || !i.admin));
  const sorted = [...queues].sort((a, b) => Number(counts[b.badge!] > 0) - Number(counts[a.badge!] > 0));
  const total = queues.reduce((n, i) => n + counts[i.badge!], 0);
  return (
    <section aria-labelledby="needs-you" className="space-y-3">
      <h2 id="needs-you" className="text-lg font-bold m-0">
        {total > 0 ? <>Needs you <span className="num" style={{ color: 'var(--fire)' }}>· {total}</span></> : 'All caught up'}
      </h2>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5">
        {sorted.map((i) => {
          const n = counts[i.badge!];
          return (
            <Link
              key={i.href}
              href={i.href}
              data-testid="needs-you-tile"
              className="card card-hover flex flex-col gap-0.5 sm:gap-1 no-underline !py-3 sm:!py-4"
              style={{ color: 'var(--text)', ...(n > 0 ? { borderColor: 'var(--fire-line)', background: 'var(--fire-dim)' } : {}) }}
            >
              <span className="num text-xl sm:text-2xl font-bold" style={{ color: n > 0 ? 'var(--fire)' : 'var(--text-faint)' }}>{n}</span>
              <span className="text-sm font-semibold">{i.label}</span>
              {i.hint && <span className="text-xs hidden sm:block" style={{ color: 'var(--text-faint)' }}>{i.hint}</span>}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
