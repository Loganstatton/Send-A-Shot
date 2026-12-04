import Link from 'next/link';
import type { Metadata } from 'next';
import { requireUser } from '@/lib/auth';
import { getArtistsClaimedByUser } from '@/lib/db';
import { getNotificationsForUser } from '@/lib/notifications';
import { getWeeklyChallenges } from '@/lib/challenges';
import { ACCOUNT_TYPE_LABELS } from '@/lib/types';
import ArtistAvatar from '@/components/ArtistAvatar';
import LogoutButton from '@/components/LogoutButton';

export const metadata: Metadata = { title: 'You' };
export const dynamic = 'force-dynamic';

// The phone's "You" tab (components/next/MobileTabBar.tsx): everything that isn't Discover, Feed, Portfolio or
// Ranks, in short groups instead of one long menu. Desktop reaches the same pages from the header.
export default async function YouPage() {
  const user = await requireUser();
  const [notifications, claimed, week] = await Promise.all([
    getNotificationsForUser(user), getArtistsClaimedByUser(user.id), getWeeklyChallenges(user.id),
  ]);
  const unread = notifications.filter((n) => !n.read).length;
  const isStaff = user.role === 'internal' || user.role === 'admin';
  type Item = { href: string; label: string; detail?: string };
  const groups: { title: string; items: Item[] }[] = [
    { title: 'Play', items: [
      { href: '/next/notifications', label: 'Notifications', detail: unread > 0 ? `${unread} new` : undefined },
      { href: '/next/watchlist', label: 'Watchlist' },
      { href: '/next/leagues', label: 'Leagues' },
      { href: '/next/challenges', label: 'Weekly challenges', detail: `${week.completedCount} of ${week.challenges.length}` },
      { href: '/next/activity', label: 'Market activity' },
    ] },
    { title: 'Find artists', items: [
      { href: '/next/submit-artist', label: 'Submit an artist' },
      ...claimed.map((a) => ({ href: `/next/my-artist/${a.id}`, label: `My artist: ${a.name}` })),
    ] },
    { title: 'Account', items: [
      { href: '/settings', label: 'Settings' },
      { href: '/next/how-it-works', label: 'How NEXT works' },
      { href: '/next/feedback', label: 'Send feedback' },
      ...(isStaff ? [{ href: '/', label: 'Switch to Scout' }] : []),
      ...(user.role === 'admin' ? [{ href: '/admin/users', label: 'Admin' }] : []),
    ] },
  ];
  return (
    <div className="flex flex-col gap-6 max-w-[560px]">
      <h1 className="sr-only">You</h1>
      <Link href={`/next/profile/${user.id}`} className="next-card next-card-hover flex items-center gap-4 p-4">
        <ArtistAvatar name={user.name} photoUrl={user.avatar_url} size="md" />
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-[16px] truncate">{user.name}</span>
          {user.account_type && (
            <span className="inline-block mt-1 text-[11px] font-semibold rounded-full" style={{ padding: '2px 9px', border: '1px solid var(--ember-line)', background: 'var(--ember-dim)', color: 'var(--ember)' }}>
              {ACCOUNT_TYPE_LABELS[user.account_type]}{user.account_status === 'pending' ? ' · pending' : ''}
            </span>
          )}
        </span>
        <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>View profile</span>
      </Link>
      {groups.filter((g) => g.items.length > 0).map((g) => (
        <section key={g.title} aria-labelledby={`you-${g.title}`}>
          <h2 id={`you-${g.title}`} className="text-[11px] uppercase tracking-[0.08em] font-semibold m-0 mb-2 ml-1" style={{ color: 'var(--text-faint)' }}>{g.title}</h2>
          <ul className="next-card list-none p-0 m-0 overflow-hidden">
            {g.items.map((it, i) => (
              <li key={it.href} style={i > 0 ? { borderTop: '1px solid var(--border-soft)' } : undefined}>
                <Link href={it.href} className="flex items-center gap-3 min-h-[50px] px-4 text-[15px]">
                  <span className="flex-1">{it.label}</span>
                  {it.detail && <span className="text-[13px]" style={{ color: it.label === 'Notifications' ? 'var(--ember)' : 'var(--text-muted)' }}>{it.detail}</span>}
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-faint)" strokeWidth={2} aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <LogoutButton className="next-btn-ghost text-sm px-4 py-3 rounded-[12px] w-full flex justify-center" />
    </div>
  );
}
