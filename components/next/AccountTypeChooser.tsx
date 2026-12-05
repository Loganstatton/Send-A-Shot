'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import GenrePicker from './GenrePicker';
import VerificationCode from './VerificationCode';

const MAX_SCOUT_GENRES = 6;   // mirrors lib/account-types.ts
const PICKS = 3;

type Step = 'pick' | 'trader' | 'artist' | 'scout' | 'sent';
type Kind = 'artist' | 'scout';

const inputStyle: React.CSSProperties = { border: '1px solid var(--border-soft)', background: 'var(--bg)', color: 'var(--text)' };
const inputClass = 'w-full rounded-[10px] px-3.5 py-2.5 text-sm outline-none';
const labelClass = 'text-xs font-semibold block mb-1.5';

// The first thing a new player sees: are they a Trader, an Artist or a Scout? One choice, kept for good
// (lib/account-types.ts). Trader is active at once; Artist and Scout send an application for review. Unlike the
// walkthrough after it, this can't be skipped — nobody trades before choosing.
export default function AccountTypeChooser({ genreOptions, artists }: { genreOptions: string[]; artists: { id: number; name: string }[] }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>('pick');
  const [sentKind, setSentKind] = useState<Kind>('artist');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Artist form
  const [stageName, setStageName] = useState('');
  const [artistId, setArtistId] = useState('');
  const [genre, setGenre] = useState('');
  const [links, setLinks] = useState(['', '']);
  const [bio, setBio] = useState('');
  const [topSong, setTopSong] = useState('');
  const [noAi, setNoAi] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  // Scout form
  const [genres, setGenres] = useState<string[]>([]);
  const [why, setWhy] = useState('');
  const [picks, setPicks] = useState(Array.from({ length: PICKS }, () => ({ name: '', link: '' })));
  const [ownLink, setOwnLink] = useState('');

  useEffect(() => { headingRef.current?.focus(); setError(''); }, [step]);
  // Arriving from "Join as an artist" (/next/for-artists → /next?join=artist): open the Artist form straight away.
  useEffect(() => { if (new URLSearchParams(window.location.search).get('join') === 'artist') setStep('artist'); }, []);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, select, textarea')];
    if (focusable.length === 0) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === headingRef.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  async function send(body: unknown): Promise<{ verificationCode?: string | null } | null> {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/next/account-type', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error ?? 'Something went wrong — try again.'); return null; }
      return data;
    } catch {
      setError('Couldn’t reach NEXT — check your connection and try again.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function becomeTrader() {
    if (await send({ type: 'trader' })) router.refresh();   // the walkthrough for Traders follows
  }

  async function apply(kind: Kind) {
    const application = kind === 'artist'
      ? { stageName, artistId: artistId ? Number(artistId) : null, genre, links: links.filter((l) => l.trim()), bio, topSongUrl: topSong, noAi, termsAccepted }
      : { genres, why, picks, link: ownLink };
    const sent = await send({ type: kind, application });
    if (!sent) return;
    setCode(sent.verificationCode ?? null);
    // The trading walkthrough isn't for Artists or Scouts.
    await fetch('/api/next/onboarding/complete', { method: 'POST' }).catch(() => {});
    setSentKind(kind);
    setStep('sent');
  }

  const heading = (text: string) => (
    <h2 id="account-type-title" ref={headingRef} tabIndex={-1} className="font-display font-bold text-[24px] mb-2 leading-tight outline-none">{text}</h2>
  );
  const muted = { color: 'var(--text-muted)' };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'oklch(10% 0.01 40 / 0.72)', backdropFilter: 'blur(4px)' }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-type-title"
        onKeyDown={onKeyDown}
        data-testid="account-type-chooser"
        className="next-card w-full max-w-[520px] max-h-[calc(100vh-2rem)] overflow-y-auto p-7 sm:p-8"
        style={{ background: 'var(--surface)' }}
      >
        {step === 'pick' && (
          <>
            <div className="flex items-baseline gap-0.5 font-display font-extrabold text-[20px] mb-5">
              <span>NEXT</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--ember)] self-center ml-1 shadow-[0_0_12px_var(--ember)]" />
            </div>
            {heading('How will you use NEXT?')}
            <p className="text-[13.5px] leading-relaxed mb-5" style={muted}>
              Pick one. <strong style={{ color: 'var(--text)' }}>It’s permanent</strong> — you can’t switch later, so nobody can rate artists or be one and also trade them.
            </p>
            <div className="flex flex-col gap-3">
              {([
                ['trader', 'Trader', 'Back emerging artists with virtual Credits, climb the leaderboards and prove you found them first.', 'Start right away'],
                ['artist', 'Artist', 'You make the music. Get your own profile where fans can follow and talk to you. Artists don’t trade.', 'Needs approval'],
                ['scout', 'Scout', 'You find talent before anyone else. Get a Scout profile and put artists forward. Scouts don’t trade.', 'Needs approval'],
              ] as const).map(([key, title, blurb, note]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStep(key)}
                  className="text-left rounded-[12px] p-4 transition-colors hover:border-[var(--ember-line)]"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--border-soft)' }}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="font-display font-bold text-[17px]">{title}</span>
                    <span className="text-[11px] font-mono" style={{ color: key === 'trader' ? 'var(--ember)' : 'var(--text-faint)' }}>{note}</span>
                  </span>
                  <span className="block text-[13px] mt-1" style={muted}>{blurb}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 'trader' && (
          <>
            {heading('Become a Trader?')}
            <p className="text-[13.5px] leading-relaxed mb-6" style={muted}>
              You’ll start with 10,000 virtual Credits to back artists. This is final — a Trader account can’t become an Artist or a Scout later.
            </p>
            {error && <p role="alert" className="text-sm mb-3" style={{ color: 'var(--down)' }}>{error}</p>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setStep('pick')} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Back</button>
              <button type="button" disabled={busy} onClick={becomeTrader} className="next-btn-primary px-5 py-2 rounded-[9px] text-[13px] font-bold">
                {busy ? 'Saving…' : 'Yes, I’m a Trader'}
              </button>
            </div>
          </>
        )}

        {step === 'artist' && (
          <form onSubmit={(e) => { e.preventDefault(); void apply('artist'); }} className="flex flex-col gap-4">
            <div>
              {heading('Apply as an Artist')}
              <p className="text-[13px] m-0" style={muted}>Get your own page on NEXT: your profile, your posts, and a price your fans move by backing you. We check every Artist is really who they say — you&apos;ll get a code to put in your bio. Artist accounts never trade.</p>
            </div>
            <div>
              <label htmlFor="artist-stage-name" className={labelClass} style={muted}>Artist name</label>
              <input id="artist-stage-name" className={inputClass} style={inputStyle} value={stageName} onChange={(e) => setStageName(e.target.value)} maxLength={80} required />
            </div>
            {artists.length > 0 && (
              <div>
                <label htmlFor="artist-existing" className={labelClass} style={muted}>Already on NEXT? Pick your profile</label>
                <select id="artist-existing" className={inputClass} style={inputStyle} value={artistId} onChange={(e) => setArtistId(e.target.value)}>
                  <option value="">I’m not on NEXT yet</option>
                  {artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="artist-genre" className={labelClass} style={muted}>Genre</label>
              <input id="artist-genre" className={inputClass} style={inputStyle} value={genre} onChange={(e) => setGenre(e.target.value)} maxLength={40} placeholder="e.g. R&B" />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className={labelClass} style={muted}>Links to your music or socials (at least one)</legend>
              {links.map((l, i) => (
                <input key={i} aria-label={`Link ${i + 1}`} className={inputClass} style={inputStyle} value={l} placeholder={i === 0 ? 'instagram.com/yourname' : 'youtube.com/@yourname (optional)'}
                  onChange={(e) => setLinks(links.map((x, j) => (j === i ? e.target.value : x)))} required={i === 0} />
              ))}
            </fieldset>
            <div>
              <label htmlFor="artist-bio" className={labelClass} style={muted}>Short bio (shown on your profile)</label>
              <textarea id="artist-bio" rows={3} className={inputClass} style={inputStyle} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={500} />
            </div>
            <div>
              <label htmlFor="artist-top-song" className={labelClass} style={muted}>The song fans should hear first (optional)</label>
              <input id="artist-top-song" className={inputClass} style={inputStyle} value={topSong} onChange={(e) => setTopSong(e.target.value)} placeholder="Spotify, YouTube or SoundCloud link" />
            </div>
            <label className="flex items-start gap-2.5 text-[13px]" style={muted}>
              <input type="checkbox" checked={noAi} onChange={(e) => setNoAi(e.target.checked)} required className="mt-0.5" />
              <span>My music is made by me, not generated by AI. AI-generated artists aren&apos;t allowed on NEXT and are removed.</span>
            </label>
            <label className="flex items-start gap-2.5 text-[13px]" style={muted}>
              <input type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} required className="mt-0.5" />
              <span>I&apos;ve read and accept the <Link href="/terms/artists" target="_blank" className="underline" style={{ color: 'var(--text)' }}>Artist Terms</Link> — including that NEXT is a game, I don&apos;t trade, and I won&apos;t tell fans they&apos;ll make money.</span>
            </label>
            {error && <p role="alert" className="text-sm m-0" style={{ color: 'var(--down)' }}>{error}</p>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setStep('pick')} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Back</button>
              <button type="submit" disabled={busy} className="next-btn-primary px-5 py-2 rounded-[9px] text-[13px] font-bold">{busy ? 'Sending…' : 'Send application'}</button>
            </div>
          </form>
        )}

        {step === 'scout' && (
          <form onSubmit={(e) => { e.preventDefault(); void apply('scout'); }} className="flex flex-col gap-4">
            <div>
              {heading('Apply as a Scout')}
              <p className="text-[13px] m-0" style={muted}>Show us your ear. While we review, you can browse NEXT. Scout accounts never trade.</p>
            </div>
            <div>
              <p id="scout-genres-label" className={labelClass} style={muted}>Genres you know best (up to {MAX_SCOUT_GENRES})</p>
              <GenrePicker options={genreOptions} selected={genres} onChange={setGenres} max={MAX_SCOUT_GENRES} labelledBy="scout-genres-label" />
            </div>
            <div>
              <label htmlFor="scout-why" className={labelClass} style={muted}>Why would you be a great Scout?</label>
              <textarea id="scout-why" rows={4} className={inputClass} style={inputStyle} value={why} onChange={(e) => setWhy(e.target.value)} maxLength={1000} required
                placeholder="Playlists you run, artists you spotted early, shows you book…" />
              <p className="text-[11.5px] mt-1 mb-0" style={{ color: 'var(--text-faint)' }}>{why.trim().length < 40 ? `At least 40 characters (${why.trim().length} so far).` : 'Shown on your Scout profile.'}</p>
            </div>
            <fieldset className="flex flex-col gap-3">
              <legend className={labelClass} style={muted}>{PICKS} emerging artists you’d put on NEXT</legend>
              {picks.map((p, i) => (
                <div key={i} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input aria-label={`Artist ${i + 1} name`} className={inputClass} style={inputStyle} value={p.name} placeholder={`Artist ${i + 1}`} maxLength={80} required
                    onChange={(e) => setPicks(picks.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  <input aria-label={`Artist ${i + 1} link`} className={inputClass} style={inputStyle} value={p.link} placeholder="Link to their music" required
                    onChange={(e) => setPicks(picks.map((x, j) => (j === i ? { ...x, link: e.target.value } : x)))} />
                </div>
              ))}
            </fieldset>
            <div>
              <label htmlFor="scout-link" className={labelClass} style={muted}>Your own page, playlist or blog (optional)</label>
              <input id="scout-link" className={inputClass} style={inputStyle} value={ownLink} onChange={(e) => setOwnLink(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm m-0" style={{ color: 'var(--down)' }}>{error}</p>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setStep('pick')} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Back</button>
              <button type="submit" disabled={busy} className="next-btn-primary px-5 py-2 rounded-[9px] text-[13px] font-bold">{busy ? 'Sending…' : 'Send application'}</button>
            </div>
          </form>
        )}

        {step === 'sent' && (
          <>
            {heading(sentKind === 'artist' && code ? 'One last step: prove it’s you' : 'Application sent')}
            {sentKind === 'artist' && code ? (
              <div className="flex flex-col gap-4 mb-6">
                <p className="text-[13.5px] leading-relaxed m-0" style={muted}>
                  Your application is in. Put this code in your bio so we know the account is really yours — your page goes live as soon as
                  we&apos;ve seen it and approved you.
                </p>
                <VerificationCode code={code} />
                <p className="text-[12.5px] m-0" style={{ color: 'var(--text-faint)' }}>This code stays at the top of NEXT until you&apos;re approved.</p>
              </div>
            ) : (
              <p className="text-[13.5px] leading-relaxed mb-6" style={muted}>
                Thanks — our team will review your {sentKind === 'artist' ? 'Artist' : 'Scout'} application. Until then you can listen and browse
                everything on NEXT. We’ll show the decision at the top of NEXT.
              </p>
            )}
            <button type="button" onClick={() => router.refresh()} className="next-btn-primary w-full text-center py-3 rounded-[10px] text-[14px] font-bold">
              Start browsing
            </button>
          </>
        )}
      </div>
    </div>
  );
}
