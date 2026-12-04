'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import LogoutButton from '@/components/LogoutButton';
import { activeScoutItem, reviewTotal, scoutNavFor, type ScoutCounts, type ScoutNavItem } from '@/lib/scout-nav';

// SCOUT's frame for staff (lib/scout-nav.ts holds the list). Desktop: a sidebar with every page in four groups,
// badges on the queues waiting for someone. Phone: a slim title bar, the page, and a bottom bar with Today ·
// Candidates · Artists · NEXT · Menu; Menu opens the same grouped list full-screen.
export default function ScoutShell({
  userName, isAdmin, counts, children,
}: { userName: string; isAdmin: boolean; counts: ScoutCounts; children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { setMenuOpen(false); }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [menuOpen]);

  const groups = scoutNavFor(isAdmin);
  const active = activeScoutItem(pathname, isAdmin);
  const waiting = reviewTotal(counts, isAdmin);

  return (
    <div className="lg:flex min-h-screen">
      <a href="#main-content" className="scout-skip-link">Skip to content</a>

      {/* Desktop sidebar */}
      <aside
        aria-label="SCOUT"
        className="hidden lg:flex flex-col w-[232px] shrink-0 sticky top-0 h-screen overflow-y-auto px-3 py-4 gap-5"
        style={{ background: 'var(--bg-2)', borderRight: '1px solid var(--border-soft)' }}
      >
        <Logo />
        <NavList groups={groups} counts={counts} activeHref={active?.href} todayBadge={waiting} />
        <div className="mt-auto flex flex-col gap-1 pt-3" style={{ borderTop: '1px solid var(--border-soft)' }}>
          <SideLink href="/next" label="Open NEXT" active={false} />
          <SideLink href="/next/profile" label={userName} active={false} />
          <SideLink href="/settings" label="Settings" active={pathname.startsWith('/settings')} />
          <LogoutButton className="scout-nav-link text-left" />
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        {/* Phone title bar */}
        <header
          className="lg:hidden sticky top-0 z-30 flex items-center justify-between gap-3 px-4 h-14"
          style={{ background: 'oklch(11.5% 0.014 240 / 0.95)', backdropFilter: 'blur(10px)', borderBottom: '1px solid var(--border-soft)' }}
        >
          <Logo compact />
          <Link href="/artists/new" aria-label="Add an artist" className="w-10 h-10 -mr-2 flex items-center justify-center rounded-full" style={{ color: 'var(--accent)' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </Link>
        </header>

        <main id="main-content" tabIndex={-1} className="scout-main outline-none max-w-[76rem] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-28 lg:py-8">{children}</main>
      </div>

      {/* Phone bottom bar */}
      <nav
        aria-label="SCOUT"
        data-testid="scout-tab-bar"
        className="lg:hidden fixed left-0 right-0 bottom-0 z-40 grid grid-cols-5 px-1 pt-1.5"
        style={{ background: 'oklch(11.5% 0.014 240 / 0.97)', borderTop: '1px solid var(--border-soft)', paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}
      >
        <Tab href="/" label="Today" active={pathname === '/'} badge={waiting} icon={<><path d="M3 11.5 12 4l9 7.5" /><path d="M5 10v10h14V10" /></>} />
        <Tab href="/discovery" label="Candidates" active={pathname.startsWith('/discovery')} badge={counts.candidates} icon={<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>} />
        <Tab href="/screener" label="Artists" active={pathname.startsWith('/screener') || pathname.startsWith('/artists')} icon={<><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>} />
        <Tab href="/next" label="NEXT" active={false} icon={<><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>} />
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-expanded={menuOpen}
          aria-controls="scout-menu"
          className="flex flex-col items-center justify-center gap-1 min-h-[48px] text-[11px]"
          style={{ color: menuOpen ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          Menu
        </button>
      </nav>

      {/* Phone full-screen menu */}
      {menuOpen && (
        <div id="scout-menu" role="dialog" aria-modal="true" aria-label="SCOUT menu" className="lg:hidden fixed inset-0 z-50 overflow-y-auto px-4 pt-3 pb-10" style={{ background: 'var(--bg)' }}>
          <div className="flex items-center justify-between h-12 mb-2">
            <Logo compact />
            <button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu" className="w-11 h-11 -mr-2 flex items-center justify-center rounded-full" style={{ color: 'var(--text-muted)' }} autoFocus>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <NavList groups={groups} counts={counts} activeHref={active?.href} todayBadge={waiting} large />
          <ul className="mt-5 rounded-2xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)' }}>
            {[['/next', 'Open NEXT'], ['/next/profile', userName], ['/settings', 'Settings']].map(([href, label], i) => (
              <li key={href} style={{ borderTop: i ? '1px solid var(--border-soft)' : 0 }}>
                <Link href={href} className="flex items-center min-h-[48px] px-4 text-[15px]" style={{ color: 'var(--text)' }}>{label}</Link>
              </li>
            ))}
            <li style={{ borderTop: '1px solid var(--border-soft)' }}>
              <LogoutButton className="w-full text-left min-h-[48px] px-4 text-[15px]" />
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}

function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className={`flex items-center gap-2 font-bold tracking-tight ${compact ? 'text-[15px]' : 'text-[16px] px-2.5'}`} style={{ color: 'var(--text)' }}>
      <span className="w-1.5 h-1.5 rounded-sm" style={{ background: 'var(--accent)', boxShadow: '0 0 8px var(--accent-line)' }} />
      SCOUT
    </Link>
  );
}

function Badge({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="num ml-auto min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center" style={{ background: 'var(--fire)', color: 'var(--on-accent)' }}>
      <span className="sr-only">, </span>{n > 99 ? '99+' : n}<span className="sr-only"> waiting</span>
    </span>
  );
}

function SideLink({ href, label, active, badge = 0, large = false }: { href: string; label: string; active: boolean; badge?: number; large?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`scout-nav-link flex items-center gap-2 ${large ? 'min-h-[48px] px-4 text-[15px]' : ''}`}
      style={active ? { background: 'var(--accent-dim)', color: 'var(--accent)', fontWeight: 600 } : undefined}
    >
      <span className="truncate">{label}</span>
      <Badge n={badge} />
    </Link>
  );
}

function NavList({ groups, counts, activeHref, todayBadge, large = false }: {
  groups: ReturnType<typeof scoutNavFor>; counts: ScoutCounts; activeHref?: string; todayBadge: number; large?: boolean;
}) {
  const link = (i: ScoutNavItem) => <SideLink key={i.href} href={i.href} label={i.label} active={activeHref === i.href} badge={i.badge ? counts[i.badge] : 0} large={large} />;
  return (
    <nav aria-label={large ? 'All SCOUT pages' : 'SCOUT pages'} className={`flex flex-col ${large ? 'gap-5' : 'gap-4'}`}>
      <div className={large ? 'rounded-2xl overflow-hidden' : ''} style={large ? { background: 'var(--surface)', border: '1px solid var(--border-soft)' } : undefined}>
        <SideLink href="/" label="Today" active={activeHref === '/'} badge={todayBadge} large={large} />
      </div>
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h2 className={`m-0 mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] ${large ? 'px-1' : 'px-2.5'}`} style={{ color: 'var(--text-faint)' }}>{g.title}</h2>
          {large ? (
            <ul className="rounded-2xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)' }}>
              {g.items.map((i, n) => <li key={i.href} style={{ borderTop: n ? '1px solid var(--border-soft)' : 0 }}>{link(i)}</li>)}
            </ul>
          ) : (
            <div className="flex flex-col gap-0.5">{g.items.map(link)}</div>
          )}
        </section>
      ))}
    </nav>
  );
}

function Tab({ href, label, active, badge = 0, icon }: { href: string; label: string; active: boolean; badge?: number; icon: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className="relative flex flex-col items-center justify-center gap-1 min-h-[48px] text-[11px]"
      style={{ color: active ? 'var(--accent)' : 'var(--text-muted)', fontWeight: active ? 600 : 400 }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>
      {label}
      {badge > 0 && (
        <span className="num absolute top-0.5 left-1/2 ml-2 min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center text-[10px] font-bold" style={{ background: 'var(--fire)', color: 'var(--on-accent)' }}>
          <span className="sr-only">, </span>{badge > 9 ? '9+' : badge}<span className="sr-only"> waiting</span>
        </span>
      )}
    </Link>
  );
}
