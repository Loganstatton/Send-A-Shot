'use client';
import { useEffect, useState } from 'react';
import type { RetirementPreview } from '@/lib/artist-retirement';

const credits = (c: number) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Admin → NEXT roster: take the artists who didn't sign up themselves off NEXT (lib/artist-retirement.ts). Shows what
// each holder would be paid first; nothing happens until you confirm.
export default function RetireArtists() {
  const [rows, setRows] = useState<RetirementPreview[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [signupOnly, setSignupOnly] = useState<boolean | null>(null);
  const load = () => fetch('/api/admin/retire-artists').then((r) => r.json()).then((d) => { setRows(d.candidates ?? []); setSignupOnly(!!d.signupOnly); setPicked(new Set((d.candidates ?? []).map((c: RetirementPreview) => c.artistId))); }).catch(() => setRows([]));
  useEffect(() => { load(); }, []);

  async function retire() {
    const chosen = (rows ?? []).filter((r) => picked.has(r.artistId));
    const total = chosen.reduce((t, r) => t + r.payoutCents, 0);
    const holders = chosen.reduce((t, r) => t + r.holders, 0);
    const reason = window.prompt(`Retire ${chosen.length} artist(s) from NEXT? ${holders} holding(s) are bought back for ${credits(total)} Credits in total. This can't be undone. Why? (kept in the audit log)`, 'Only artists who sign up themselves are listed on NEXT');
    if (!reason) return;
    setBusy(true); setMessage('');
    const res = await fetch('/api/admin/retire-artists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artistIds: chosen.map((r) => r.artistId), reason }) }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) { setMessage(data.error ?? 'Failed — nothing was changed for artists not listed below.'); return; }
    const done = (data.results ?? []).filter((r: { ok: boolean }) => r.ok).length;
    setMessage(`Retired ${done} of ${chosen.length}. Market books: ${data.reconciliationOk ? 'balanced ✓' : 'PROBLEM — see Market integrity'}.`);
    load();
  }

  async function toggleSignupOnly(on: boolean) {
    const res = await fetch('/api/admin/retire-artists', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signupOnly: on }) }).catch(() => null);
    if (res?.ok) setSignupOnly(on);
  }

  if (rows === null) return <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Loading…</p>;
  return (
    <section className="card space-y-3" aria-labelledby="retire-heading" data-testid="retire-artists">
      <h2 id="retire-heading" className="text-lg font-bold m-0">Artists who didn&apos;t sign up ({rows.length})</h2>
      <p className="text-sm m-0" style={{ color: 'var(--text-faint)' }}>
        NEXT lists only artists who joined and accepted the Artist Terms. Retiring one buys back every holder&apos;s shares at
        their full current value (what selling alone would pay, as their portfolio shows), hides the artist and stops
        trading for good. Founding Believer cards and history are kept. Holders get a notification.
      </p>
      {rows.length === 0 ? <p className="text-sm m-0" style={{ color: 'var(--text-muted)' }}>None left.</p> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left"><tr style={{ color: 'var(--text-faint)' }}>
                <th className="font-normal pb-2 pr-2"><input type="checkbox" aria-label="Select all" checked={picked.size === rows.length} onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((r) => r.artistId)) : new Set())} /></th>
                <th className="font-normal pb-2 pr-3">Artist</th><th className="font-normal pb-2 pr-3">Holders</th><th className="font-normal pb-2 pr-3">Paid back</th><th className="font-normal pb-2">NEXT covers</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.artistId} style={{ borderTop: '1px solid var(--border-soft)' }}>
                    <td className="py-1.5 pr-2"><input type="checkbox" aria-label={`Retire ${r.name}`} checked={picked.has(r.artistId)} onChange={(e) => { const s = new Set(picked); if (e.target.checked) s.add(r.artistId); else s.delete(r.artistId); setPicked(s); }} /></td>
                    <td className="py-1.5 pr-3"><a href={`/next/artists/${r.artistId}`} className="underline">{r.name}</a></td>
                    <td className="py-1.5 pr-3 num">{r.holders}</td>
                    <td className="py-1.5 pr-3 num">{credits(r.payoutCents)}</td>
                    <td className="py-1.5 num">{r.topUpCents > 0 ? credits(r.topUpCents) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy || picked.size === 0} onClick={retire}>
            {busy ? 'Retiring…' : `Retire ${picked.size} selected`}
          </button>
        </>
      )}
      {message && <p role="status" className="text-sm m-0">{message}</p>}
      <label className="flex items-start gap-2 text-sm pt-2" style={{ borderTop: '1px solid var(--border-soft)' }}>
        <input type="checkbox" className="mt-1" checked={!!signupOnly} disabled={signupOnly === null} onChange={(e) => toggleSignupOnly(e.target.checked)} data-testid="signup-only" />
        <span><strong>Only artists who join NEXT</strong> — artists a Scout adds or approves from a scan stay in Scout and don&apos;t appear on NEXT. Artists who sign up (and pass the bio-code check) are listed as before.</span>
      </label>
    </section>
  );
}
