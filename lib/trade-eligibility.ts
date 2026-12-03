import type { User } from './types';
import { ACCOUNT_TYPE_LABELS } from './types';

// Who may BUY on NEXT (lib/account-types.ts explains the account types). Only an active Trader, or staff, whose
// tools and trading are outside the account types. Selling is never blocked by this: anyone holding shares — for
// example a Trader an admin later made an Artist — can always get out.
type Who = Pick<User, 'role' | 'account_type' | 'account_status'>;
const isStaff = (user: Pick<User, 'role'>) => user.role === 'internal' || user.role === 'admin';

export function canTrade(user: Who): boolean {
  if (isStaff(user)) return true;
  return user.account_type === 'trader' && user.account_status === 'approved';
}

export function tradeBlockedReason(user: Who): string | null {
  if (canTrade(user)) return null;
  if (!user.account_type) return 'Choose how you’ll use NEXT first — only Trader accounts back artists.';
  return `${ACCOUNT_TYPE_LABELS[user.account_type]} accounts don’t trade on NEXT — that keeps the market fair for everyone.`;
}
