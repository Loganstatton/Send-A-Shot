'use client';
import { useState } from 'react';

// Admin: suspend or unsuspend a player's account (lib/suspension.ts). Asks for a reason, which goes in the audit log.
export default function SuspendButton({ userId, name, suspended: initial, onChange, className = 'btn text-xs' }: {
  userId: number; name: string; suspended: boolean; onChange?: (suspended: boolean) => void; className?: string;
}) {
  const [suspended, setSuspended] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function toggle() {
    let reason: string | null = null;
    if (!suspended) {
      reason = window.prompt(`Suspend ${name}? They're signed out, can't sign in, and their profile, posts, comments and Takes stop showing. Why? (kept in the audit log)`);
      if (reason === null) return;
    } else if (!window.confirm(`Unsuspend ${name}? Their account and everything they posted come back.`)) return;
    setBusy(true); setError('');
    const res = await fetch(`/api/admin/users/${userId}/suspend`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ suspend: !suspended, reason }),
    }).catch(() => null);
    setBusy(false);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setError(data.error ?? 'Failed — try again.'); return; }
    setSuspended(!suspended);
    onChange?.(!suspended);
  }
  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className={className} disabled={busy} onClick={toggle} data-testid={`suspend-${userId}`}
        style={suspended ? undefined : { color: 'var(--down)' }}>
        {busy ? 'Saving…' : suspended ? 'Unsuspend' : 'Suspend account'}
      </button>
      {error && <span role="alert" className="text-xs" style={{ color: 'var(--down)' }}>{error}</span>}
    </span>
  );
}
