// SCOUT's navigation, in one place: the desktop sidebar, the phone menu and the "Needs you" tiles on the Today
// page all read this list, so a new page is added once and can't end up unreachable again.
//
// Groups follow what a person is doing: deciding on things waiting for them (Review), working with artists,
// watching the game's numbers, and running the site (Admin). `admin` items show to admins only (the pages refuse
// everyone else anyway); `badge` names a count from ScoutCounts.

export type ScoutCounts = {
  candidates: number; applications: number; claims: number; requests: number; reports: number; support: number; errors: number;
};

export type ScoutNavItem = { href: string; label: string; admin?: boolean; badge?: keyof ScoutCounts; hint?: string };
export type ScoutNavGroup = { title: string; items: ScoutNavItem[] };

export const SCOUT_NAV: ScoutNavGroup[] = [
  { title: 'Review', items: [
    { href: '/discovery', label: 'New candidates', badge: 'candidates', hint: 'Artists the scans found — listen, then approve or pass' },
    { href: '/admin/applications', label: 'Applications', admin: true, badge: 'applications', hint: 'People asking to be an Artist or Scout' },
    { href: '/artist-claims', label: 'Artist claims', badge: 'claims', hint: 'Artists claiming their profile' },
    { href: '/artist-requests', label: 'Artist requests', badge: 'requests', hint: 'Corrections, impersonation and removal requests' },
    { href: '/admin/feed-reports', label: 'Reports', admin: true, badge: 'reports', hint: 'Posts, comments and profiles players reported — act within 24 hours' },
    { href: '/admin/support', label: 'Support', admin: true, badge: 'support', hint: 'Messages from the Support page — answer within 24 hours' },
    { href: '/admin/feedback', label: 'Feedback', admin: true },
  ] },
  { title: 'Artists', items: [
    { href: '/screener', label: 'Screener' },
    { href: '/artists/new', label: 'Add an artist' },
    { href: '/collections', label: 'Collections' },
    { href: '/admin/next-roster', label: 'NEXT roster', admin: true },
    { href: '/admin/discovery', label: 'Scan history', admin: true },
  ] },
  { title: 'Numbers', items: [
    { href: '/metrics', label: 'Metrics' },
    { href: '/admin/market', label: 'Market maker', admin: true },
    { href: '/admin/market-integrity', label: 'Market integrity', admin: true },
    { href: '/admin/scout-accuracy', label: 'Was Scout right?', admin: true },
  ] },
  { title: 'Admin', items: [
    { href: '/admin/users', label: 'Users', admin: true },
    { href: '/admin/invites', label: 'Invites', admin: true },
    { href: '/admin/email', label: 'Email', admin: true },
    { href: '/admin/sync', label: 'Sync health', admin: true },
    { href: '/admin/errors', label: 'Errors', admin: true, badge: 'errors' },
    { href: '/admin/backups', label: 'Backups', admin: true },
    { href: '/admin/audit', label: 'Audit log', admin: true },
  ] },
];

export function scoutNavFor(isAdmin: boolean): ScoutNavGroup[] {
  return SCOUT_NAV.map((g) => ({ ...g, items: g.items.filter((i) => isAdmin || !i.admin) })).filter((g) => g.items.length > 0);
}

// The page a path belongs to (longest matching href), for highlighting and the phone's title bar.
export function activeScoutItem(pathname: string, isAdmin: boolean): ScoutNavItem | null {
  if (pathname === '/') return { href: '/', label: 'Today' };
  let best: ScoutNavItem | null = null;
  for (const g of scoutNavFor(isAdmin)) for (const i of g.items) {
    if ((pathname === i.href || pathname.startsWith(`${i.href}/`)) && (!best || i.href.length > best.href.length)) best = i;
  }
  if (!best && pathname.startsWith('/artists/')) return { href: '/screener', label: 'Artist' };
  if (!best && pathname.startsWith('/settings')) return { href: '/settings', label: 'Settings' };
  return best;
}

// What's waiting on a person, for the Review badge and the Today page.
export function reviewTotal(c: ScoutCounts, isAdmin: boolean): number {
  return c.candidates + c.claims + c.requests + (isAdmin ? c.applications + c.reports + c.support : 0);
}
