'use client';
import { useState } from 'react';
import { LocalDateTime } from '@/components/LocalTime';
import { SUPPORT_TOPICS } from '@/lib/support-topics';
import type { SupportRequest } from '@/lib/support';

// Admin → Support: messages from the public Support page. Reply by email (the button opens your mail app), then mark it
// answered. Open messages come first.
export default function SupportInbox({ initial }: { initial: SupportRequest[] }) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState<number | null>(null);
  async function setHandled(id: number, handled: boolean) {
    setBusy(id);
    const res = await fetch(`/api/admin/support/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handled }) }).catch(() => null);
    setBusy(null);
    if (res?.ok) setRows((rs) => rs.map((r) => (r.id === id ? { ...r, handled_at: handled ? new Date().toISOString() : null } : r)));
  }
  if (rows.length === 0) return <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No messages yet.</p>;
  return (
    <ul className="list-none p-0 m-0 flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.id} className="card flex flex-col gap-2" data-testid={`support-${r.id}`} style={r.handled_at ? { opacity: 0.6 } : { borderColor: 'var(--fire-line)' }}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
            <strong>{SUPPORT_TOPICS[r.topic] ?? r.topic}</strong>
            <span>{r.name} · {r.email}{r.user_id ? <> · <a href={`/next/profile/${r.user_id}`} className="underline">account #{r.user_id}</a></> : ' · not signed in'}</span>
            <span className="text-xs" style={{ color: 'var(--text-faint)' }}><LocalDateTime iso={r.created_at} /></span>
            {r.handled_at && <span className="badge">Answered</span>}
          </div>
          <p className="m-0 text-sm whitespace-pre-wrap">{r.message}</p>
          <div className="flex gap-2">
            <a className="btn text-sm" href={`mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent('Re: your message to NEXT')}`}>Reply by email</a>
            <button type="button" className="btn text-sm" disabled={busy === r.id} onClick={() => setHandled(r.id, !r.handled_at)}>
              {r.handled_at ? 'Reopen' : 'Mark answered'}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
