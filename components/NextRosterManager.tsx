'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { RosterRow } from '@/lib/next-roster';
import { countryLabel, isUsOrUnknown } from '@/lib/us-only';

export default function NextRosterManager({ roster }: { roster: RosterRow[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const listed = useMemo(() => roster.filter((r) => r.listed), [roster]);
  const hidden = useMemo(() => roster.filter((r) => !r.listed), [roster]);
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectedListed = listed.filter((r) => selected.has(r.id));
  const selectedHidden = hidden.filter((r) => selected.has(r.id));

  // NEXT is US-only for now (lib/us-only.ts): look up each listed artist's YouTube channel country.
  async function checkCountries() {
    setBusy(true); setMessage(null);
    const res = await fetch('/api/admin/next-roster/countries', { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMessage(body.error ?? 'Couldn’t reach YouTube. Try again later.'); return; }
    setMessage(`Checked ${body.checked} artist${body.checked === 1 ? '' : 's'}${body.aiFlagged?.length ? `; looks AI-generated: ${body.aiFlagged.join(', ')}` : ''}${body.noChannel?.length ? `; no YouTube channel found for ${body.noChannel.join(', ')}` : ''}.`);
    router.refresh();
  }
  const outsideUs = listed.filter((r) => r.country != null && !isUsOrUnknown(r.country));
  const aiFlagged = listed.filter((r) => r.aiFlag);

  async function apply(rows: RosterRow[], makeListed: boolean) {
    if (rows.length === 0) return;
    const verb = makeListed ? 'Relist' : 'Hide';
    if (!window.confirm(`${verb} ${rows.length} artist${rows.length === 1 ? '' : 's'} ${makeListed ? 'on' : 'from'} NEXT?\n\n${rows.map((r) => r.name).join(', ')}`)) return;
    setBusy(true); setMessage(null);
    const res = await fetch('/api/admin/next-roster', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: rows.map((r) => r.id), listed: makeListed }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMessage(body.error ?? 'That didn’t work. Try again.'); return; }
    setMessage(`${makeListed ? 'Relisted' : 'Hidden'}: ${body.changed} artist${body.changed === 1 ? '' : 's'}.`);
    setSelected(new Set());
    router.refresh();
  }

  const list = (rows: RosterRow[], title: string, all: () => void) => (
    <div className="card space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="font-semibold m-0">{title} <span className="num text-sm" style={{ color: 'var(--text-faint)' }}>({rows.length})</span></h2>
        {rows.length > 0 && <button type="button" className="btn text-xs" onClick={all}>Select all</button>}
      </div>
      {rows.length === 0 ? <p className="text-sm m-0" style={{ color: 'var(--text-faint)' }}>None.</p> : (
        <ul className="list-none p-0 m-0 grid sm:grid-cols-2 gap-1">
          {rows.map((r) => (
            <li key={r.id}>
              <label className="flex items-center gap-2 text-sm py-1 cursor-pointer">
                <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                <span className="truncate">{r.name}</span>
                <span className="text-xs shrink-0" style={{ color: 'var(--text-faint)' }}>{r.genre ?? ''}{r.holders > 0 ? ` · ${r.holders} holder${r.holders === 1 ? '' : 's'}` : ''}</span>
                {r.aiFlag && <span data-testid={`ai-${r.id}`} title={r.aiFlag} className="text-xs shrink-0" style={{ color: 'var(--down)' }}>AI?</span>}
                {r.country != null && (
                  <span data-testid={`country-${r.id}`} className="text-xs shrink-0 ml-auto" style={{ color: isUsOrUnknown(r.country) ? 'var(--text-faint)' : 'var(--down)' }}>{countryLabel(r.country)}</span>
                )}
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 sticky top-0 py-2 z-10" style={{ background: 'var(--bg)' }}>
        <button type="button" className="btn btn-primary text-sm" disabled={busy || selectedListed.length === 0} onClick={() => apply(selectedListed, false)}>
          Hide {selectedListed.length || ''} from NEXT
        </button>
        <button type="button" className="btn text-sm" disabled={busy || selectedHidden.length === 0} onClick={() => apply(selectedHidden, true)}>
          Relist {selectedHidden.length || ''}
        </button>
        {selected.size > 0 && <button type="button" className="btn text-sm" onClick={() => setSelected(new Set())}>Clear selection</button>}
        <button type="button" className="btn text-sm" disabled={busy} onClick={checkCountries}>Check country &amp; AI on YouTube</button>
        {aiFlagged.length > 0 && (
          <button type="button" className="btn text-sm" onClick={() => setSelected(new Set(aiFlagged.map((r) => r.id)))}>Select {aiFlagged.length} flagged as AI</button>
        )}
        {outsideUs.length > 0 && (
          <button type="button" className="btn text-sm" onClick={() => setSelected(new Set(outsideUs.map((r) => r.id)))}>Select {outsideUs.length} outside the US</button>
        )}
        {message && <span role="status" className="text-sm" style={{ color: 'var(--text-muted)' }}>{message}</span>}
      </div>
      {list(listed, 'On NEXT', () => setSelected((s) => new Set([...s, ...listed.map((r) => r.id)])))}
      {list(hidden, 'Hidden from NEXT', () => setSelected((s) => new Set([...s, ...hidden.map((r) => r.id)])))}
    </div>
  );
}
