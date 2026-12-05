'use client';
import { usePathname } from 'next/navigation';
import Header from '@/components/Header';
import ScoutShell from '@/components/scout/ScoutShell';
import type { ScoutCounts } from '@/lib/scout-nav';
import type { User } from '@/lib/types';
import { isNextShellPath } from '@/lib/next-shell-paths';

// Which frame a page gets. NEXT's pages (and the sign-in pages players reach from NEXT) bring their own shell;
// staff on every other page get SCOUT's (sidebar on desktop, bottom bar on a phone); anyone else, the plain header.

export default function AppFrame({ user, counts, children }: { user: User | null; counts: ScoutCounts; children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  const isInternal = user?.role === 'internal' || user?.role === 'admin';
  const nextOwned = isNextShellPath(pathname);
  if (user && isInternal && !nextOwned) {
    return <ScoutShell userName={user.name} isAdmin={user.role === 'admin'} counts={counts}>{children}</ScoutShell>;
  }
  return (
    <>
      <Header user={user} newCandidateCount={counts.candidates} pendingArtistClaimCount={counts.claims} openArtistRequestCount={counts.requests} />
      {/* NEXT's pages have their own <main> (NextShell); a second one around it would be two main landmarks. */}
      {nextOwned ? <div className="container py-6">{children}</div> : <main className="container py-6">{children}</main>}
    </>
  );
}
