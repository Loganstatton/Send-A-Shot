import { db } from './pg';
import { logAdminAction } from './audit';
import { ISSUANCE, postLedgerEntry, userAccount } from './market-ledger';
import { isOwner } from './owner';
import type { User } from './types';

// The owner (lib/owner.ts) setting a player's Credit balance — the only way Credits change outside the signup grant,
// a trade and account deletion. Like the signup grant it goes through the ledger (from or back to 'issuance'), in the
// same transaction as the balance, so reconciliation still proves every Credit is accounted for. Every change is in
// the audit log with the before, the after and the reason.
export const MAX_BALANCE_CENTS = 10_000_000_000; // 100,000,000 Credits

export async function setCreditBalance(
  actor: Pick<User, 'id' | 'email'>, userId: number, newBalanceCents: number, reason: string,
): Promise<{ ok: true; beforeCents: number; afterCents: number } | { ok: false; error: string; status?: number }> {
  if (!isOwner(actor)) return { ok: false, error: 'Only the owner can change Credits.', status: 403 };
  if (!Number.isInteger(newBalanceCents) || newBalanceCents < 0 || newBalanceCents > MAX_BALANCE_CENTS) {
    return { ok: false, error: 'Enter a balance between 0 and 100,000,000 Credits (up to 2 decimals).' };
  }
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) return { ok: false, error: 'Say why (it goes in the audit log).' };
  const result = await db.transaction(async () => {
    const row = (await db.prepare('SELECT next_credits_cents FROM users WHERE id = ? FOR UPDATE').get(userId)) as { next_credits_cents: number } | undefined;
    if (!row) return null;
    const before = Number(row.next_credits_cents);
    const delta = newBalanceCents - before;
    if (delta !== 0) {
      await db.prepare('UPDATE users SET next_credits_cents = ? WHERE id = ?').run(newBalanceCents, userId);
      await postLedgerEntry('owner_adjustment', [
        { account: ISSUANCE, amountCents: -delta, userId },
        { account: userAccount(userId), amountCents: delta, userId },
      ], { memo: why });
    }
    return before;
  });
  if (result === null) return { ok: false, error: 'User not found.', status: 404 };
  const fmt = (c: number) => `${(c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} Credits`;
  await logAdminAction(actor.id, 'credits_changed', { type: 'user', id: userId }, `${fmt(result)} → ${fmt(newBalanceCents)}: ${why}`);
  return { ok: true, beforeCents: result, afterCents: newBalanceCents };
}
