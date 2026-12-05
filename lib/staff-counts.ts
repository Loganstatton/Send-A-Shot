import type { User } from './types';
import type { ScoutCounts } from './scout-nav';
import { getErrorReportCount, getNewDiscoveryCandidateCount, getPendingArtistClaimCount, getReportedUserTakePosts } from './db';
import { getPendingApplicationCount } from './account-types';
import { getOpenRequestCount } from './artist-requests';
import { getReportedProfileItems, getReportedProfiles } from './profile-social';
import { getOpenSupportCount } from './support';

// What's waiting on staff, for SCOUT's badges and the "Needs you" tiles. Admin-only queues are counted for admins only.
// Reports and Support are what the Terms promise to answer within 24 hours.
export async function getScoutCounts(user: Pick<User, 'role'> | null): Promise<ScoutCounts> {
  const isInternal = user?.role === 'internal' || user?.role === 'admin';
  const isAdmin = user?.role === 'admin';
  const [candidates, claims, requests, applications, items, takes, profiles, support, errors] = await Promise.all([
    isInternal ? getNewDiscoveryCandidateCount() : 0,
    isInternal ? getPendingArtistClaimCount() : 0,
    isInternal ? getOpenRequestCount() : 0,
    isAdmin ? getPendingApplicationCount() : 0,
    isAdmin ? getReportedProfileItems().then((r) => r.length) : 0,
    isAdmin ? getReportedUserTakePosts().then((r) => r.length) : 0,
    isAdmin ? getReportedProfiles().then((r) => r.length) : 0,
    isAdmin ? getOpenSupportCount() : 0,
    isAdmin ? getErrorReportCount(24) : 0,
  ]);
  return { candidates, claims, requests, applications, reports: items + takes + profiles, support, errors };
}
