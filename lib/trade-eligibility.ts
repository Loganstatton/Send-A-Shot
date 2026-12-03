import type { User } from './types';
import { ACCOUNT_TYPE_LABELS } from './types';
import { isOwner } from './owner';

// Who may BUY on NEXT (lib/account-types.ts explains the account types): an active Trader, or the owner (lib/owner.ts).
// Staff (internal/admin) don't trade: they see and approve artists before players do, so buying would be trading on
// inside knowledge. Selling is never blocked by this: anyone holding shares can always get out.
// Server-only (the owner check reads a server setting); pass the answer to client components as a prop.
type Who = Pick<User, 'role' | 'account_type' | 'account_status' | 'email'>;
const isStaff = (user: Pick<User, 'role'>) => user.role === 'internal' || user.role === 'admin';

export function canTrade(user: Who): boolean {
  if (isOwner(user)) return true;
  if (isStaff(user)) return false;
  return user.account_type === 'trader' && user.account_status === 'approved';
}

export function tradeBlockedReason(user: Who): string | null {
  if (canTrade(user)) return null;
  if (isStaff(user)) return 'Staff accounts don’t trade on NEXT — you see and approve artists before players do.';
  if (!user.account_type) return 'Choose how you’ll use NEXT first — only Trader accounts back artists.';
  return `${ACCOUNT_TYPE_LABELS[user.account_type]} accounts don’t trade on NEXT — that keeps the market fair for everyone.`;
}
