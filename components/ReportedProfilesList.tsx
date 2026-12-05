'use client';
import { useState } from 'react';
import type { ReportedProfile } from '@/lib/profile-social';
import SuspendButton from '@/components/SuspendButton';

// Staff: profiles people reported for their photo, name or bio (lib/profile-social.ts). Clear removes the photo and
// bio (a name is changed under Admin → Users); Dismiss keeps them. Both clear the reports and are audit-logged.
export default function ReportedProfilesList({ initial }: { initial: ReportedProfile[] }) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState<number | null>(null);
  async function act(id: number, action: 'clear' | 'dismiss') {
    if (action === 'clear' && !window.confirm('Remove this player’s photo and bio?')) return;
    setBusy(id);
    const res = await fetch(`/api/admin/profile-reports/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) }).catch(() => null);
    setBusy(null);
    if (res?.ok) setRows((r) => r.filter((x) => x.id !== id));
  }
  if (rows.length === 0) return <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No reported profiles right now.</p>;
  return (
    <ul className="list-none p-0 m-0 flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.id} className="rounded-lg p-3 flex flex-wrap items-start gap-3" style={{ border: '1px solid var(--border-soft)' }} data-testid={`reported-profile-${r.id}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the reported photo itself */}
          {r.avatar_url ? <img src={r.avatar_url} alt="" className="w-12 h-12 rounded-full object-cover" /> : <div className="w-12 h-12 rounded-full" style={{ background: 'var(--surface-2)' }} />}
          <div className="flex-1 min-w-[200px] text-sm">
            <a href={`/next/profile/${r.id}`} className="font-semibold underline">{r.name}</a> <span style={{ color: 'var(--text-faint)' }}>{r.email}</span>
            {r.bio && <p className="m-0 mt-1" style={{ color: 'var(--text-muted)' }}>“{r.bio}”</p>}
            <p className="m-0 mt-1 text-xs" style={{ color: 'var(--text-faint)' }}>
              {r.report_count} report{r.report_count === 1 ? '' : 's'}{r.reasons.length > 0 ? ` · ${r.reasons.join(' · ')}` : ''}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary" disabled={busy === r.id} onClick={() => act(r.id, 'clear')}>Clear photo &amp; bio</button>
            <button type="button" className="btn" disabled={busy === r.id} onClick={() => act(r.id, 'dismiss')}>Dismiss</button>
            <SuspendButton userId={r.id} name={r.name} suspended={false} className="btn" onChange={(s) => { if (s) setRows((rs) => rs.filter((x) => x.id !== r.id)); }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
