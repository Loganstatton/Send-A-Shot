import type { User } from './types';

// The owner: the account(s) named in ADMIN_EMAILS (the same setting that bootstraps the first admin, lib/auth.ts).
// Server-only — the setting isn't sent to the browser. The owner is the one staff account allowed to trade, and the
// only account that can change someone's Credits.
export function ownerEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}
export function isOwner(user: Pick<User, 'email'> | null | undefined): boolean {
  return !!user?.email && ownerEmails().includes(user.email.toLowerCase());
}
