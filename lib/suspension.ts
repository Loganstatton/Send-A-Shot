import { db } from './pg';
import { logAdminAction } from './audit';
import type { User } from './types';

// Suspending an account (Terms §5, "What you post"): for someone who posts slurs, harassment or other content that
// breaks the rules, or abuses other players. App Review guideline 1.2 asks that reports are acted on within 24 hours
// by removing the content and removing the person; this is the "removing the person" part.
//
// A suspended account:
//   - is signed out everywhere at once (session_version moves on) and can't sign in again (lib/auth.ts, login route);
//   - disappears for everyone else: its profile, posts, comments, Takes and feed activity, and leaderboard places;
//   - keeps its data, so a mistake can be undone (Unsuspend), and its trades stay in the market's history.
// Only admins can do it; staff accounts and your own can't be suspended. Every change goes in the audit log.

export const SUSPENDED_MESSAGE = 'This account is suspended for breaking the NEXT rules. If you think that’s a mistake, contact support from the Support page.';

type Result = { ok: true } | { ok: false; error: string; status: number };

export async function setSuspended(admin: Pick<User, 'id' | 'role'>, userId: number, suspend: boolean, reason?: unknown): Promise<Result> {
  if (admin.role !== 'admin') return { ok: false, error: 'forbidden', status: 403 };
  if (userId === admin.id) return { ok: false, error: 'You can’t suspend your own account.', status: 400 };
  const target = (await db.prepare('SELECT role, suspended_at FROM users WHERE id = ?').get(userId)) as { role: string; suspended_at: string | null } | undefined;
  if (!target) return { ok: false, error: 'Not found.', status: 404 };
  if (suspend) {
    if (target.role !== 'public') return { ok: false, error: 'Staff accounts can’t be suspended — change their role first.', status: 400 };
    const why = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    if (!why) return { ok: false, error: 'Say why (it’s kept in the audit log).', status: 400 };
    if (target.suspended_at) return { ok: true };
    await db.prepare('UPDATE users SET suspended_at = ?, suspended_reason = ?, session_version = COALESCE(session_version, 0) + 1 WHERE id = ?')
      .run(new Date().toISOString(), why, userId);
    // Their reports are handled: the whole account is gone from view.
    await db.prepare("DELETE FROM profile_reports WHERE target_kind = 'profile' AND target_id = ?").run(userId);
    await logAdminAction(admin.id, 'user_suspended', { type: 'user', id: userId }, why);
  } else {
    if (!target.suspended_at) return { ok: true };
    await db.prepare('UPDATE users SET suspended_at = NULL, suspended_reason = NULL WHERE id = ?').run(userId);
    await logAdminAction(admin.id, 'user_unsuspended', { type: 'user', id: userId });
  }
  return { ok: true };
}
