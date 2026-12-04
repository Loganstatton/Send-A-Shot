'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

// The phone's main navigation (hidden from lg up, where the header carries it): five tabs at the bottom of the
// screen, like a native app. Everything that isn't one of the four main tabs lives under "You" (/next/you).
// On an artist page the Buy/Sell bar takes this spot instead.
const YOU_PATHS = ['/next/you', '/next/notifications', '/next/watchlist', '/next/leagues', '/next/challenges', '/next/profile',
  '/next/activity', '/next/submit-artist', '/next/how-it-works', '/next/my-artist', '/next/feedback', '/next/pro', '/settings'];

export default function MobileTabBar({ unreadNotifications = 0 }: { unreadNotifications?: number }) {
  const pathname = usePathname() ?? '/next';
  if (/^\/next\/artists\/\d+\/?$/.test(pathname)) return null;
  const starts = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  const tabs = [
    { href: '/next', label: 'Discover', active: pathname === '/next' || ['/next/artists', '/next/genres', '/next/collections'].some(starts),
      icon: <><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></> },
    { href: '/next/feed', label: 'Feed', active: starts('/next/feed'),
      icon: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 9h8M8 13h8M8 17h5" /></> },
    { href: '/next/portfolio', label: 'Portfolio', active: starts('/next/portfolio'),
      icon: <><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></> },
    { href: '/next/leaderboard', label: 'Ranks', active: starts('/next/leaderboard'),
      icon: <><path d="M8 21h8M12 17v4M17 4H7v5a5 5 0 0 0 10 0z" /><path d="M17 6h3a3 3 0 0 1-3 4M7 6H4a3 3 0 0 0 3 4" /></> },
    { href: '/next/you', label: 'You', active: YOU_PATHS.some(starts), badge: unreadNotifications,
      icon: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></> },
  ];
  return (
    <nav
      aria-label="Main"
      data-testid="mobile-tab-bar"
      className="lg:hidden fixed left-0 right-0 bottom-0 z-40 grid grid-cols-5 px-1 pt-1.5"
      style={{ background: 'oklch(12% 0.012 40 / 0.96)', backdropFilter: 'blur(12px)', borderTop: '1px solid var(--border-soft)', paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}
    >
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? 'page' : undefined}
          className="relative flex flex-col items-center justify-center gap-1 min-h-[48px] text-[11px]"
          style={{ color: t.active ? 'var(--ember)' : 'var(--text-muted)', fontWeight: t.active ? 600 : 400 }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{t.icon}</svg>
          {t.label}
          {t.badge ? (
            <span className="num absolute top-0.5 left-1/2 ml-2 min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center text-[10px] font-bold" style={{ background: 'var(--ember)', color: 'var(--bg)' }}>
              <span className="sr-only">, </span>{t.badge > 9 ? '9+' : t.badge}<span className="sr-only"> unread notifications</span>
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
