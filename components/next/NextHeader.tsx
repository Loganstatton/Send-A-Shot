'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { User } from '@/lib/types';
import { formatCents } from '@/lib/format';
import LogoutButton from '@/components/LogoutButton';

// NEXT's own nav — deliberately separate from Scout's Header. A public
// user should never see Admin/Screener/Candidates/Add Artist here; those
// stay entirely on Scout's side. See components/Header.tsx, which now
// renders nothing on /next/* routes so the two never double up.
export default function NextHeader({
  user,
  unreadNotifications = 0,
  hasClaimedArtist = false,
  canTrade = false,
}: {
  user: User | null;
  unreadNotifications?: number;
  hasClaimedArtist?: boolean;
  // Whether this player can trade (lib/trade-eligibility.ts, worked out on the server): only they see a balance.
  canTrade?: boolean;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  if (!user) return <GuestHeader pathname={pathname ?? '/next'} />;
  const is = (p: string) => pathname === p || (p !== '/next' && pathname?.startsWith(p));
  const isInternal = user.role === 'internal' || user.role === 'admin';

  const links = [
    { href: '/next/feed', label: 'Feed', active: is('/next/feed') },
    { href: '/next', label: 'Discover', active: pathname === '/next' || pathname?.startsWith('/next/artists') },
    { href: '/next/activity', label: 'Activity', active: is('/next/activity') },
    { href: '/next/portfolio', label: 'Portfolio', active: is('/next/portfolio') },
    { href: '/next/leaderboard', label: 'Leaderboard', active: is('/next/leaderboard') },
    { href: '/next/leagues', label: 'Leagues', active: is('/next/leagues') },
    { href: '/next/challenges', label: 'Challenges', active: is('/next/challenges') },
    { href: '/next/watchlist', label: 'Watchlist', active: is('/next/watchlist') },
    { href: '/next/submit-artist', label: 'Submit artist', active: is('/next/submit-artist') },
    ...(hasClaimedArtist ? [{ href: '/next/my-artist', label: 'My Artist', active: is('/next/my-artist') }] : []),
  ];

  return (
    <div className="relative border-b border-[var(--border-soft)]" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className="flex items-center justify-between px-4 sm:px-6 md:px-12 py-3 lg:py-5">
        <div className="flex items-center gap-10">
          <Link href="/next" className="flex items-baseline gap-0.5 font-display font-extrabold text-[22px] tracking-[-0.01em]">
            <span>NEXT</span>
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--ember)] self-center ml-1 shadow-[0_0_12px_var(--ember)]" />
          </Link>
          {/* 2xl:, not sm: — with 9-10 links (Leagues and Challenges added) plus the
              credits pill, bell, avatar, Settings, and Log out all
              competing for room on the right, this row genuinely doesn't
              fit until roughly 1536px wide (confirmed: it visibly
              overflowed/wrapped at tablet-portrait 768px, phone-landscape
              844px, ~1030px, and — once Leagues and Challenges were added —
              at 1280px too). The
              hamburger menu below already renders the same links cleanly
              at any width, so this just hands off to it until there's
              genuinely enough room instead of overflowing. */}
          <nav className="hidden 2xl:flex items-center gap-6 text-sm">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className={`relative pb-[22px] ${l.active ? 'font-medium' : ''}`}
                style={{ color: l.active ? 'var(--text)' : 'var(--text-muted)' }}
              >
                {l.label}
                {l.active && <span className="absolute left-0 right-0 -bottom-[21px] h-0.5 rounded-full" style={{ background: 'var(--ember)' }} />}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-2 sm:gap-3">
          {isInternal && (
            <Link href="/" className="hidden 2xl:inline text-xs" style={{ color: 'var(--text-faint)' }}>
              Switch to Scout →
            </Link>
          )}
          {/* Artist and Scout accounts don't trade (lib/account-types.ts), so a balance would only confuse. */}
          {canTrade && (
            <div className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 rounded-full bg-[var(--surface)] border border-[var(--border-soft)]">
              <span className="hidden sm:inline font-mono text-xs text-[var(--text-faint)]">Credits</span>
              <span className="num text-xs font-semibold">{formatCents(user.next_credits_cents)}</span>
            </div>
          )}
          <Link
            href="/next/notifications"
            aria-label={unreadNotifications > 0 ? `${unreadNotifications} unread notifications` : 'Notifications'}
            className="next-icon-btn relative flex lg:hidden xl:flex w-10 h-10 xl:w-9 xl:h-9 rounded-full bg-[var(--surface-2)] border border-[var(--border-soft)] items-center justify-center"
            style={{ borderColor: is('/next/notifications') ? 'var(--ember-line)' : 'var(--border-soft)', color: 'var(--text-muted)' }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {unreadNotifications > 0 && (
              <span
                className="num absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center text-[10px] font-bold"
                style={{ background: 'var(--ember)', color: 'var(--bg)' }}
              >
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </Link>
          <Link
            href="/next/profile"
            className="next-icon-btn hidden xl:flex w-9 h-9 rounded-full bg-[var(--surface-2)] border border-[var(--border-soft)] items-center justify-center font-display font-bold text-sm overflow-hidden"
            style={{ color: 'var(--text-muted)' }}
          >
            {user.avatar_url && !avatarFailed ? (
              // eslint-disable-next-line @next/next/no-img-element -- arbitrary user-entered URL, not a next/image candidate.
              <img src={user.avatar_url} alt="" onError={() => setAvatarFailed(true)} className="w-full h-full object-cover" />
            ) : (
              user.name.trim().charAt(0).toUpperCase() || '?'
            )}
          </Link>
          <Link href="/settings" className="next-btn-ghost text-xs px-3 py-2 hidden 2xl:inline-flex rounded-lg">Settings</Link>
          <LogoutButton className="next-btn-ghost text-xs px-3 py-2 hidden 2xl:inline-flex" />
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            className="next-icon-btn hidden lg:flex 2xl:hidden w-9 h-9 rounded-full items-center justify-center border active:scale-90"
            style={{ borderColor: 'var(--border-soft)', color: 'var(--text)' }}
          >
            {menuOpen ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M6 6l12 12M18 6 6 18" /></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
            )}
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav
          className="next-menu-panel hidden lg:flex 2xl:hidden absolute left-0 right-0 top-full z-30 flex-col px-4 py-3 gap-1"
          style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border-soft)' }}
        >
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              onClick={() => setMenuOpen(false)}
              className="px-2 py-3 text-[15px] rounded-lg"
              style={{ color: l.active ? 'var(--text)' : 'var(--text-muted)', fontWeight: l.active ? 600 : 400, background: l.active ? 'var(--surface)' : 'transparent' }}
            >
              {l.label}
            </Link>
          ))}
          <Link
            href="/next/notifications"
            onClick={() => setMenuOpen(false)}
            className="px-2 py-3 text-[15px] rounded-lg flex items-center justify-between"
            style={{ color: 'var(--text-muted)' }}
          >
            Notifications
            {unreadNotifications > 0 && (
              <span className="num text-xs font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'var(--ember)', color: 'var(--bg)' }}>
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </Link>
          <Link href="/next/profile" onClick={() => setMenuOpen(false)} className="px-2 py-3 text-[15px] rounded-lg" style={{ color: 'var(--text-muted)' }}>
            Profile
          </Link>
          <Link href="/settings" onClick={() => setMenuOpen(false)} className="px-2 py-3 text-[15px] rounded-lg" style={{ color: 'var(--text-muted)' }}>
            Settings
          </Link>
          <Link href="/next/how-it-works" onClick={() => setMenuOpen(false)} className="px-2 py-3 text-[15px] rounded-lg" style={{ color: 'var(--text-muted)' }}>
            How NEXT works
          </Link>
          {isInternal && (
            <Link href="/" onClick={() => setMenuOpen(false)} className="px-2 py-3 text-[15px] rounded-lg" style={{ color: 'var(--text-faint)' }}>
              Switch to Scout →
            </Link>
          )}
          <div className="pt-2 mt-1" style={{ borderTop: '1px solid var(--border-soft)' }}>
            <LogoutButton className="next-btn-ghost text-sm px-4 py-2.5 rounded-[10px] w-full flex justify-center" />
          </div>
        </nav>
      )}
    </div>
  );
}

// What a signed-out visitor sees: only the pages they can actually open,
// plus a clear way in. "Sign up" carries the current page so signing up
// from an artist page lands back on that artist.
function GuestHeader({ pathname }: { pathname: string }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const back = pathname && pathname !== '/next' ? `?next=${encodeURIComponent(pathname)}` : '';
  const links = [
    { href: '/next', label: 'Discover', active: pathname === '/next' || pathname.startsWith('/next/artists') },
    { href: '/next/leaderboard', label: 'Leaderboard', active: pathname.startsWith('/next/leaderboard') },
    { href: '/next/how-it-works', label: 'How it works', active: pathname.startsWith('/next/how-it-works') },
  ];
  return (
    <div className="relative border-b border-[var(--border-soft)]">
      <div className="flex items-center justify-between px-4 sm:px-6 md:px-12 py-5">
        <div className="flex items-center gap-10">
          <Link href="/next" className="flex items-baseline gap-0.5 font-display font-extrabold text-[22px] tracking-[-0.01em]">
            <span>NEXT</span>
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--ember)] self-center ml-1 shadow-[0_0_12px_var(--ember)]" />
          </Link>
          <nav className="hidden sm:flex items-center gap-6 text-sm">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className={`relative pb-[22px] ${l.active ? 'font-medium' : ''}`} style={{ color: l.active ? 'var(--text)' : 'var(--text-muted)' }}>
                {l.label}
                {l.active && <span className="absolute left-0 right-0 -bottom-[21px] h-0.5 rounded-full" style={{ background: 'var(--ember)' }} />}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-2">
          {/* Not on the page it would link to: no "Sign up free" on the sign-up page, no "Log in" on the log-in page. */}
          {pathname !== '/login' && <Link href={`/login${back}`} className="next-btn-ghost text-sm px-3.5 py-2 rounded-lg">Log in</Link>}
          {pathname !== '/signup' && <Link href={`/signup${back}`} className="next-btn-primary text-sm font-semibold px-4 py-2 rounded-lg">Sign up free</Link>}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            className="next-icon-btn sm:hidden w-9 h-9 rounded-full flex items-center justify-center border active:scale-90"
            style={{ borderColor: 'var(--border-soft)', color: 'var(--text)' }}
          >
            {menuOpen ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M6 6l12 12M18 6 6 18" /></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
            )}
          </button>
        </div>
      </div>
      {menuOpen && (
        <nav className="next-menu-panel sm:hidden absolute left-0 right-0 top-full z-30 flex flex-col px-4 py-3 gap-1" style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border-soft)' }}>
          {links.map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setMenuOpen(false)} className="px-2 py-3 text-[15px] rounded-lg" style={{ color: l.active ? 'var(--text)' : 'var(--text-muted)', fontWeight: l.active ? 600 : 400 }}>
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
