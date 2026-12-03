'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { LocalDateTime } from '@/components/LocalTime';
import type { AccountApplication, ArtistApplicationAnswers, ScoutApplicationAnswers } from '@/lib/account-types';

// One pending Artist or Scout application on /admin/applications, with approve / turn down.
export default function ApplicationReview({ application: a, claimable }: { application: AccountApplication; claimable: { id: number; name: string }[] }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [artistId, setArtistId] = useState(a.artist_id ? String(a.artist_id) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isArtist = a.kind === 'artist';
  const artist = a.answers as ArtistApplicationAnswers;
  const scout = a.answers as ScoutApplicationAnswers;
  // The profile they picked stays choosable even though it's no longer "unclaimed" for anyone else.
  const options = a.artist_id && !claimable.some((c) => c.id === a.artist_id) ? [{ id: a.artist_id, name: a.artist_name ?? `#${a.artist_id}` }, ...claimable] : claimable;

  async function decide(decision: 'approved' | 'rejected') {
    if (decision === 'rejected' && !window.confirm(`Turn down ${a.user_name}? They'll see your note and can become a Trader instead.`)) return;
    setBusy(true);
    setError('');
    const res = await fetch(`/api/admin/applications/${a.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, note, ...(isArtist ? { artistId: artistId ? Number(artistId) : null } : {}) }),
    });
    setBusy(false);
    if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? 'Failed — try again.'); return; }
    router.refresh();
  }

  const link = (href: string) => <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline break-all">{href}</a>;

  return (
    <article className="card space-y-3" data-testid={`application-${a.id}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold m-0">
          {isArtist ? 'Artist' : 'Scout'} · {a.user_name} <span className="text-sm font-normal" style={{ color: 'var(--text-faint)' }}>{a.user_email}</span>
        </h2>
        <span className="text-xs" style={{ color: 'var(--text-faint)' }}>Applied <LocalDateTime iso={a.created_at} /></span>
      </header>
      {isArtist ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt style={{ color: 'var(--text-faint)' }}>Artist name</dt><dd>{artist.stageName}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Their NEXT profile</dt><dd>{a.artist_name ?? 'Not on NEXT yet'}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Genre</dt><dd>{artist.genre || '—'}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Links</dt><dd className="space-y-0.5">{artist.links.map((l) => <div key={l}>{link(l)}</div>)}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Bio</dt><dd className="whitespace-pre-wrap">{artist.bio || '—'}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>How to verify</dt><dd className="whitespace-pre-wrap font-medium">{artist.verification}</dd>
        </dl>
      ) : (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt style={{ color: 'var(--text-faint)' }}>Genres</dt><dd>{scout.genres.join(', ')}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Why them</dt><dd className="whitespace-pre-wrap">{scout.why}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Their 3 picks</dt>
          <dd className="space-y-0.5">{scout.picks.map((p) => <div key={p.name}>{p.name} — {link(p.link)}</div>)}</dd>
          <dt style={{ color: 'var(--text-faint)' }}>Their own link</dt><dd>{scout.link ? link(scout.link) : '—'}</dd>
        </dl>
      )}
      {isArtist && (
        <label className="block text-sm">
          <span style={{ color: 'var(--text-faint)' }}>On approval, give them this NEXT profile</span>
          <select className="input mt-1" value={artistId} onChange={(e) => setArtistId(e.target.value)}>
            <option value="">None — an Artist account without a NEXT listing</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      )}
      <label className="block text-sm">
        <span style={{ color: 'var(--text-faint)' }}>Note to the player (shown if you turn them down)</span>
        <input className="input mt-1" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </label>
      {error && <p role="alert" className="text-sm" style={{ color: 'var(--down)' }}>{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => decide('approved')}>Approve</button>
        <button type="button" className="btn" disabled={busy} onClick={() => decide('rejected')}>Turn down</button>
      </div>
    </article>
  );
}
