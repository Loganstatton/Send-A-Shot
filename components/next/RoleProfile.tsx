import Link from 'next/link';
import type { ArtistApplicationAnswers, ScoutApplicationAnswers } from '@/lib/account-types';

// The "about" part of an Artist's or Scout's public profile (they don't trade, so there's no portfolio):
// what they told us when they applied, minus anything private (the verification note, their email).
export default function RoleProfile({
  kind, pending, isOwnProfile, answers, artists,
}: {
  kind: 'artist' | 'scout';
  pending: boolean;
  isOwnProfile: boolean;
  answers?: ArtistApplicationAnswers | ScoutApplicationAnswers;
  artists: { id: number; name: string }[];
}) {
  const muted = { color: 'var(--text-muted)' };
  const faint = { color: 'var(--text-faint)' };
  const host = (href: string) => { try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return href; } };
  const ext = (href: string, text?: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className="underline underline-offset-2 break-all">{text ?? host(href)}</a>
  );

  if (pending || !answers) {
    return (
      <section className="next-card p-5" data-testid="role-profile">
        <p className="m-0 text-sm" style={muted}>
          {isOwnProfile
            ? `Your ${kind === 'artist' ? 'Artist' : 'Scout'} profile goes live here once your application is approved.`
            : 'This profile isn’t set up yet.'}
        </p>
      </section>
    );
  }

  if (kind === 'artist') {
    const a = answers as ArtistApplicationAnswers;
    return (
      <section className="next-card p-5 flex flex-col gap-3" data-testid="role-profile">
        <p className="m-0 text-xs font-mono uppercase tracking-[0.08em]" style={faint}>Artist{a.genre ? ` · ${a.genre}` : ''}</p>
        {a.bio && <p className="m-0 text-[15px] leading-relaxed whitespace-pre-wrap">{a.bio}</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm" style={muted}>{a.links.map((l) => <span key={l}>{ext(l)}</span>)}</div>
        {artists.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {artists.map((ar) => (
              <Link key={ar.id} href={`/next/artists/${ar.id}`} className="next-btn-ghost text-sm px-4 py-2 rounded-[10px]">{ar.name} on NEXT →</Link>
            ))}
          </div>
        )}
        <p className="m-0 text-[11.5px]" style={faint}>Artist accounts are verified by our team and never trade on NEXT.</p>
      </section>
    );
  }

  const s = answers as ScoutApplicationAnswers;
  return (
    <section className="next-card p-5 flex flex-col gap-4" data-testid="role-profile">
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-xs" style={faint}>Scouts</span>
        {s.genres.map((g) => <span key={g} className="next-pill text-[11px]" style={{ padding: '3px 10px' }}>{g}</span>)}
      </div>
      <p className="m-0 text-[15px] leading-relaxed whitespace-pre-wrap">{s.why}</p>
      <div>
        <p className="m-0 mb-2 text-xs font-mono uppercase tracking-[0.08em]" style={faint}>Artists they’d put on NEXT</p>
        <ol className="m-0 pl-5 flex flex-col gap-1 text-sm">
          {s.picks.map((p) => <li key={p.name}><span className="font-semibold">{p.name}</span> <span style={muted}>· {ext(p.link)}</span></li>)}
        </ol>
      </div>
      {s.link && <p className="m-0 text-sm" style={muted}>More: {ext(s.link)}</p>}
      <p className="m-0 text-[11.5px]" style={faint}>Scouts are approved by our team and never trade on NEXT.</p>
    </section>
  );
}
