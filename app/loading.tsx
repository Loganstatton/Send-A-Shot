'use client';
import { usePathname } from 'next/navigation';

// App Router's built-in loading UI for everything under the root layout. Scout's pages get Scout's dashboard
// skeleton; NEXT's pages (and the ones players reach from NEXT: log in, sign up, Settings, Terms, Privacy) get
// a plain NEXT-coloured screen, so a player never sees Scout's tool styling flash by on a slow load.
const PLAYER_PATHS = ['/next', '/login', '/signup', '/forgot-password', '/reset-password', '/verify-email', '/settings', '/terms', '/privacy'];

export default function RootLoading() {
  const pathname = usePathname() ?? '';
  if (PLAYER_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))) {
    return <div className="next-fullbleed" style={{ minHeight: '100vh', background: 'oklch(15% 0.012 40)' }} role="status" aria-label="Loading" />;
  }
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-8 w-64 rounded" style={{ background: 'var(--surface-2)' }} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card h-24" style={{ background: 'var(--surface-2)' }} />
        ))}
      </div>
      <div className="space-y-2.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="card h-16" style={{ background: 'var(--surface-2)' }} />
        ))}
      </div>
    </div>
  );
}
