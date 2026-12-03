'use client';
import { usePathname } from 'next/navigation';
import ArtistCardSkeleton from '@/components/next/ArtistCardSkeleton';

// App Router's built-in loading UI for every /next page. Discover's own placeholder repeats its real headline so
// nothing shifts when the market swaps in; every other page (Portfolio, Leaderboard, an artist…) gets a neutral
// placeholder, so a slow load never shows the wrong page's words.
export default function NextLoading() {
  const pathname = usePathname();
  if (pathname === '/next') {
    return (
      <div className="flex flex-col gap-10">
        <div className="flex flex-col gap-5 max-w-[720px]">
          <h1 className="font-display font-bold text-[32px] sm:text-[40px] lg:text-[46px] leading-[1.08] lg:leading-[1.05] tracking-[-0.015em] m-0" style={{ textWrap: 'balance' } as React.CSSProperties}>
            Discover tomorrow&apos;s biggest artists. <span style={{ color: 'var(--ember)' }}>Prove you found them first.</span>
          </h1>
          <p className="text-base leading-relaxed m-0 max-w-[60ch]" style={{ color: 'var(--text-muted)' }}>
            Listen to emerging musicians our Scouts are tracking, back the ones you believe in with free virtual
            credits, and get a permanent, dated record that you were early.
          </p>
        </div>
        <div className="next-card h-[220px] md:h-[320px] animate-pulse" style={{ background: 'var(--surface-2)' }} />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 6 }).map((_, i) => <ArtistCardSkeleton key={i} />)}
        </div>
      </div>
    );
  }
  return <NextPagePlaceholder />;
}

export function NextPagePlaceholder() {
  return (
    <div className="flex flex-col gap-6 animate-pulse" role="status" aria-label="Loading">
      <div className="h-9 w-56 rounded-lg" style={{ background: 'var(--surface-2)' }} />
      <div className="h-4 w-80 max-w-full rounded" style={{ background: 'var(--surface-2)' }} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => <div key={i} className="next-card h-24" style={{ background: 'var(--surface-2)' }} />)}
      </div>
      <div className="next-card h-64" style={{ background: 'var(--surface-2)' }} />
    </div>
  );
}
