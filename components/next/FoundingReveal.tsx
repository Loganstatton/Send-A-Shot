'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { haptic } from '@/lib/native-app';
import { createPortal } from 'react-dom';
import FoundingCard from '@/components/next/FoundingCard';
import type { FoundingCardData } from '@/lib/founding-card';
import { track } from '@/lib/track';

// The moment a player's first buy of an artist makes their Founding Believer record. A rendered clip plays
// full-screen (public/fb-reveal/intro.mp4: the NEXT pack drops, shakes, rips open and the card spins out — made
// with marketing/commercial/fb_reveal.py); it whites out on the hit, and out of the flash comes this player's own
// card (FoundingCard, live: their name, number, date, price and the artist's photo), then BACKER #N. and the
// buttons. Reduced motion skips the clip; so does a clip that fails to load. Skip and Esc always work.
const CUT_AT = 2.95;   // seconds into the clip: the white-out on the hit

export default function FoundingReveal({ card, onClose }: { card: FoundingCardData; onClose: () => void }) {
  const [phase, setPhase] = useState<'clip' | 'card'>('clip');
  const [mounted, setMounted] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
    track('founding_reveal_shown', { artistId: card.artistId, rank: card.rank });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPhase('card');
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [card.artistId, card.rank, onClose]);

  // Sound if the browser allows it (it follows the Buy tap), otherwise play muted rather than not at all.
  useEffect(() => {
    const v = video.current;
    if (!v || phase !== 'clip') return;
    v.muted = false;
    v.play().catch(() => { v.muted = true; v.play().catch(() => setPhase('card')); });
  }, [mounted, phase]);

  useEffect(() => { if (phase === 'card') { closeRef.current?.focus({ preventScroll: true }); void haptic('success'); } }, [phase]);

  if (!mounted) return null;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`You're backer number ${card.rank} on ${card.artistName}`} data-testid="founding-reveal"
      className="fixed inset-0 z-[100] overflow-hidden" style={{ background: 'rgb(11, 3, 1)' }}>
      {/* the clip keeps playing under the card so its sound (the boom, the shimmer) carries on */}
      <video
        ref={video}
        src="/fb-reveal/intro.mp4"
        playsInline
        preload="auto"
        aria-hidden="true"
        onTimeUpdate={(e) => { if (phase === 'clip' && e.currentTarget.currentTime >= CUT_AT) setPhase('card'); }}
        onEnded={() => setPhase('card')}
        onError={() => setPhase('card')}
        className="absolute inset-0 w-full h-full object-cover landscape:object-contain transition-opacity duration-300"
        style={{ opacity: phase === 'clip' ? 1 : 0 }}
      />
      {phase === 'card' && (
        <div className="fb-stage absolute inset-0 flex flex-col items-center justify-center gap-6 px-6 py-10">
          <div className="fb-glow" aria-hidden="true" />
          <div className="fb-ring" aria-hidden="true" />
          <div className="fb-embers" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ ['--i' as string]: i }} />)}</div>
          <div className="fb-card-in relative w-[min(78vw,380px,calc((100dvh-260px)*0.6667))]">
            <FoundingCard card={card} />
            <div className="fb-sheen" aria-hidden="true" />
          </div>
          <p className="fb-title relative m-0 text-[20px] sm:text-[24px] font-medium" style={{ letterSpacing: '0.45em', paddingLeft: '0.45em', color: 'rgb(243, 242, 237)' }}>
            BACKER #{card.rank}.
          </p>
          <div className="fb-buttons relative flex gap-3 w-full max-w-[380px]">
            <button ref={closeRef} type="button" onClick={onClose} className="flex-1 h-12 rounded-[14px] border text-[15px] font-semibold"
              style={{ borderColor: 'rgba(243, 242, 237, 0.35)', color: 'rgb(243, 242, 237)' }}>Keep going</button>
            <Link href={`/next/artists/${card.artistId}/founding-believer`} onClick={() => track('founding_reveal_view_card', { artistId: card.artistId })}
              className="flex-1 h-12 rounded-[14px] flex items-center justify-center text-[15px] font-bold" style={{ background: 'rgb(253, 104, 68)', color: 'rgb(20, 10, 8)' }}>
              See your card
            </Link>
          </div>
          <div className="fb-flash" aria-hidden="true" />
        </div>
      )}
      {phase === 'clip' && (
        <button type="button" onClick={() => setPhase('card')} className="absolute top-4 right-4 h-10 px-4 rounded-full text-[13px] font-semibold"
          style={{ background: 'rgba(0, 0, 0, 0.45)', color: 'rgba(243, 242, 237, 0.85)', border: '1px solid rgba(243, 242, 237, 0.2)', marginTop: 'env(safe-area-inset-top)' }}>
          Skip
        </button>
      )}
    </div>,
    document.body,
  );
}
