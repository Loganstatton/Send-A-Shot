import type { Metadata } from 'next';
import Link from 'next/link';
import { getSessionUser } from '@/lib/auth';
import { FOUNDING_EDITION_SPOTS, appBaseUrl } from '@/lib/artist-promo';
import InviteArtistButton from '@/components/next/InviteArtistButton';

export const metadata: Metadata = {
  title: 'For artists',
  description: 'Put your music on NEXT: fans back you early with free virtual Credits, and your first 10 backers get Founding Edition cards.',
};
export const dynamic = 'force-dynamic';

// Why and how an artist joins NEXT. Every artist on NEXT signed up themselves (lib/next-listing.ts); this page is
// where Discover's empty state, the footer and shared invites send them.
export default async function ForArtistsPage() {
  const user = await getSessionUser();
  const joinHref = !user ? `/signup?next=${encodeURIComponent('/next?join=artist')}` : !user.account_type ? '/next?join=artist' : null;
  const shareUrl = `${appBaseUrl()}/next/for-artists`;
  const steps = [
    { t: 'Sign up and choose Artist', d: 'Your stage name, genre, a short bio and where your music lives (YouTube, Instagram, Spotify…).' },
    { t: 'Prove it’s you', d: 'You get a short code like NEXT-7K2QF9. Put it in your YouTube or Instagram bio; YouTube is checked automatically.' },
    { t: 'Go live', d: 'A Scout listens and approves you. Your NEXT page goes live: your profile, your posts, and the Buy button fans use to back you.' },
  ];
  const perks = [
    { t: 'Fans back you early', d: 'Players back the artists they believe in with free virtual Credits. Your price moves as they do.' },
    { t: `Founding Edition cards`, d: `Your first ${FOUNDING_EDITION_SPOTS} backers get a numbered, dated card that proves they found you first. A reason to share your page now.` },
    { t: 'A promo kit', d: 'Your own link, a QR code, a story image and ready-made posts, plus counts of what your link brought in.' },
  ];
  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <p className="m-0 text-[12px] font-semibold tracking-[0.14em] uppercase" style={{ color: 'var(--ember)' }}>For artists</p>
        <h1 className="font-display font-bold text-[32px] sm:text-[40px] leading-tight m-0 tracking-[-0.01em]">Put your music on NEXT</h1>
        <p className="m-0 text-base leading-relaxed max-w-[56ch]" style={{ color: 'var(--text-muted)' }}>
          NEXT is a free game about finding music&apos;s next big names first. Every artist on it joined themselves, so the people
          backing you know you&apos;re real.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {joinHref ? (
            <Link href={joinHref} className="next-btn-primary px-5 py-3 rounded-[10px] text-[14.5px] font-bold" data-testid="join-as-artist">Join as an artist</Link>
          ) : (
            <p className="m-0 text-sm" style={{ color: 'var(--text-muted)' }}>
              You&apos;re signed in with a {user?.account_type === 'artist' ? 'Artist' : user?.account_type === 'scout' ? 'Scout' : 'Trader'} account.
              {user?.account_type === 'artist' ? ' Your dashboard is under You.' : ' Artists sign up with an account of their own.'}
            </p>
          )}
          <InviteArtistButton url={shareUrl} />
        </div>
      </section>

      <section aria-labelledby="perks" className="flex flex-col gap-3">
        <h2 id="perks" className="text-xs uppercase tracking-[0.08em] font-mono m-0" style={{ color: 'var(--text-faint)' }}>What you get</h2>
        <ul className="grid grid-cols-1 md:grid-cols-3 gap-3 list-none p-0 m-0">
          {perks.map((p) => (
            <li key={p.t} className="next-card p-5 flex flex-col gap-2">
              <span className="font-display font-bold text-lg">{p.t}</span>
              <span className="text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>{p.d}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="steps" className="flex flex-col gap-3">
        <h2 id="steps" className="text-xs uppercase tracking-[0.08em] font-mono m-0" style={{ color: 'var(--text-faint)' }}>How to join</h2>
        <ol className="grid grid-cols-1 md:grid-cols-3 gap-3 list-none p-0 m-0">
          {steps.map((s, i) => (
            <li key={s.t} className="next-card p-5 flex flex-col gap-2">
              <span className="num text-xs font-bold" style={{ color: 'var(--ember)' }}>{i + 1}</span>
              <span className="font-display font-bold text-lg">{s.t}</span>
              <span className="text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>{s.d}</span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="rules" className="next-card p-5 flex flex-col gap-2 text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>
        <h2 id="rules" className="font-display font-bold text-lg m-0" style={{ color: 'var(--text)' }}>The rules, briefly</h2>
        <p className="m-0">NEXT is for real, human artists: no AI-generated music. Artists never trade, not even their own page.</p>
        <p className="m-0">NEXT is a game played with virtual Credits. Credits have no cash value, and being backed on NEXT doesn&apos;t give anyone
          ownership of your music or earnings.</p>
        <p className="m-0">The full terms: <Link href="/terms/artists" className="underline">Artist Terms</Link>. Questions? <Link href="/support" className="underline">Help &amp; support</Link>.</p>
      </section>
    </div>
  );
}
