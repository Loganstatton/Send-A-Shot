import Link from 'next/link';
import { formatCents, formatPct, pctTone, toneColor } from '@/lib/format';

// A signed-out visitor's bar at the bottom of an artist page on a phone: the price, and a button that goes straight
// to sign-up (and back to this artist afterwards). Signed-in players get the Buy / Sell bar instead
// (components/next/TradeDock). lg:hidden — on wider screens the sign-up panel sits in the right column.
export default function MobileTradeBar({ artistId, artistName, priceCents, changePct }: { artistId: number; artistName: string; priceCents: number; changePct: number }) {
  return (
    <div
      className="lg:hidden fixed left-0 right-0 bottom-0 z-30 flex items-center justify-between gap-3 px-4 pt-3"
      style={{ background: 'oklch(12% 0.012 40 / 0.96)', backdropFilter: 'blur(12px)', borderTop: '1px solid var(--border-soft)', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
    >
      <div className="min-w-0">
        <div className="text-[11px] truncate" style={{ color: 'var(--text-faint)' }}>{artistName}</div>
        <div className="flex items-center gap-1.5">
          <span className="num text-[15px] font-bold">{formatCents(priceCents)}</span>
          <span className="num text-[11px] font-semibold" style={{ color: toneColor(pctTone(changePct)) }}>
            {formatPct(changePct)}
          </span>
        </div>
      </div>
      <Link
        href={`/signup?next=${encodeURIComponent(`/next/artists/${artistId}`)}`}
        className="next-btn-primary text-[15px] font-bold px-5 h-[48px] flex items-center rounded-[14px] shrink-0"
        style={{ background: 'var(--ember)', color: 'var(--on-ember)' }}
      >
        Sign up to back
      </Link>
    </div>
  );
}
