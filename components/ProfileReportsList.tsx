'use client';
import { useState } from 'react';
import Link from 'next/link';
import SuspendButton from '@/components/SuspendButton';
import type { ReportedItem } from '@/lib/profile-social';

// Reported posts and comments on Artist and Scout profiles (lib/profile-social.ts). Three reports hide an item
// automatically; staff hide or restore it here (restoring clears its reports).
export default function ProfileReportsList({ initial }: { initial: ReportedItem[] }) {
  const [items, setItems] = useState(initial);
  const [error, setError] = useState('');
  async function setHidden(item: ReportedItem, hidden: boolean) {
    setError('');
    const res = await fetch('/api/admin/profile-reports', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: item.kind, id: item.id, hidden }) });
    if (!res.ok) { setError('Failed — try again.'); return; }
    setItems(hidden ? items.map((i) => (i === item ? { ...i, hidden: true } : i)) : items.filter((i) => i !== item));
  }
  if (items.length === 0) return <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No reported profile posts or comments right now.</p>;
  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-sm" style={{ color: 'var(--down)' }}>{error}</p>}
      {items.map((i) => (
        <div key={`${i.kind}-${i.id}`} className="rounded-lg border p-3 space-y-1.5" style={{ borderColor: 'var(--border-soft)' }} data-testid={`profile-report-${i.kind}-${i.id}`}>
          <div className="text-xs flex flex-wrap gap-x-3" style={{ color: 'var(--text-faint)' }}>
            <span>{i.kind === 'post' ? 'Post' : 'Comment'} by {i.author_name} ({i.author_email})</span>
            <span>{i.report_count} {i.report_count === 1 ? 'report' : 'reports'}</span>
            <Link href={`/next/profile/${i.profile_id}`} className="underline">Open profile</Link>
            {i.hidden && <span style={{ color: 'var(--down)' }}>Hidden</span>}
          </div>
          <p className="text-sm whitespace-pre-wrap m-0">{i.body}</p>
          {i.reasons.length > 0 && <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Reasons: {i.reasons.join(' · ')}</p>}
          <div className="flex gap-2">
            {!i.hidden && <button type="button" className="btn text-sm" onClick={() => setHidden(i, true)}>Hide</button>}
            <button type="button" className="btn text-sm" onClick={() => setHidden(i, false)}>{i.hidden ? 'Restore' : 'Dismiss reports'}</button>
            <SuspendButton userId={i.author_id} name={i.author_name} suspended={false} className="btn text-sm" />
          </div>
        </div>
      ))}
    </div>
  );
}
