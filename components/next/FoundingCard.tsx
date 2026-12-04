import { Bricolage_Grotesque, IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import { formatCents } from '@/lib/format';
import type { FoundingCardData } from '@/lib/founding-card';

// The Founding Believer card, exactly as the commercial shows it (marketing/commercial/make_card.py draws the same
// card for video): black lacquer with an ember glow, the NEXT wordmark and serial, the artist's photo in an ember
// frame, the edition pill, the artist, BACKER #N in gold, who and when, and the promise that it's permanent.
// Laid out in container-width units (cqw, 1200 design px = 100cqw) so it is the same card at any size; its own
// width decides everything, so a parent only sets how wide it is.
const display = Bricolage_Grotesque({ subsets: ['latin'], weight: ['800'], display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['500'], display: 'swap' });
const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['500', '600'], display: 'swap' });

const u = (px: number) => `${(px / 12).toFixed(3)}cqw`;          // design px (of 1200) -> container units
const EMBER = 'rgb(253, 104, 68)', PAPER = 'rgb(243, 242, 237)', MUTED = 'rgb(176, 166, 156)', GOLD = 'rgb(255, 196, 120)';

export default function FoundingCard({ card, className = '' }: { card: FoundingCardData; className?: string }) {
  const nameSize = Math.min(112, 1200 * 0.86 / Math.max(card.artistName.length, 1) / 0.62);
  const line = card.rank === 1 ? (card.backers === 1 ? 'First backer' : `First of ${card.backers} backers`) : `Backer ${card.rank} of ${card.backers}`;
  return (
    <div className={className} style={{ containerType: 'inline-size' }}>
      <div
        data-testid="founding-card"
        role="img"
        aria-label={`${card.title.toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} card: ${card.artistName}, backer number ${card.rank}, locked ${card.locked}. ${line}. Backed at ${formatCents(card.priceCents)}.`}
        className="relative w-full overflow-hidden"
        style={{
          aspectRatio: '2 / 3', borderRadius: u(56), color: PAPER,
          background: `radial-gradient(60% 42% at 50% 28%, rgba(100, 33, 18, 0.9), rgba(10, 7, 6, 0) 100%),
            repeating-linear-gradient(57deg, rgba(34, 19, 15, 0.55) 0 1px, transparent 1px ${u(18)}),
            repeating-linear-gradient(-33deg, rgba(34, 19, 15, 0.55) 0 1px, transparent 1px ${u(22)}), rgb(10, 7, 6)`,
          boxShadow: '0 0 0 1px rgba(150, 70, 45, 0.55), 0 30px 80px -20px rgba(0, 0, 0, 0.8)',
        }}
      >
        <div aria-hidden="true" className="absolute" style={{ inset: u(44), borderRadius: u(46), border: `${u(3)} solid rgb(120, 52, 34)` }} />
        {/* header */}
        <div aria-hidden="true" className={`${display.className} absolute leading-none`} style={{ left: u(70), top: u(70), fontSize: u(58) }}>
          NEXT<span className="inline-block rounded-full align-baseline" style={{ width: u(16), height: u(16), marginLeft: u(14), background: EMBER }} />
        </div>
        <div aria-hidden="true" className={`${mono.className} absolute leading-none`} style={{ right: u(70), top: u(84), fontSize: u(34), color: MUTED }}>{card.serial}</div>
        {/* the artist, in an ember frame */}
        <div aria-hidden="true" className="absolute overflow-hidden" style={{
          left: u(320), top: u(200), width: u(560), height: u(560), borderRadius: u(48),
          border: `${u(5)} solid ${EMBER}`, boxShadow: `0 0 ${u(44)} ${u(6)} rgba(253, 104, 68, 0.45)`,
          background: 'radial-gradient(circle at 64% 30%, rgba(255, 205, 160, 0.95) 0 13%, rgba(235, 90, 40, 0.7) 15.5%, rgba(235, 90, 40, 0.18) 24%, transparent 34%), radial-gradient(70% 50% at 30% 100%, rgba(40, 14, 22, 1), rgba(14, 8, 8, 1))',
        }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- remote artist photo; not a next/image candidate */}
          {card.photoUrl && <img src={card.photoUrl} alt="" className="w-full h-full object-cover" />}
        </div>
        {/* edition pill */}
        <div aria-hidden="true" className="absolute inset-x-0 flex justify-center" style={{ top: u(812) }}>
          <span className={`${mono.className} flex items-center leading-none`} style={{
            height: u(70), padding: `0 ${u(36)}`, gap: u(18), fontSize: u(34), color: GOLD, borderRadius: u(35),
            border: `${u(3)} solid ${GOLD}`, background: 'rgb(38, 18, 12)',
          }}>
            <span style={{ width: u(18), height: u(18), background: GOLD, transform: 'rotate(45deg)' }} />{card.pill}
          </span>
        </div>
        {/* artist + title */}
        <div aria-hidden="true" className={`${display.className} absolute inset-x-0 text-center leading-none whitespace-nowrap`} style={{ top: u(930), fontSize: u(nameSize), letterSpacing: '0.01em' }}>
          {card.artistName.toUpperCase()}
        </div>
        <div aria-hidden="true" className={`${mono.className} absolute inset-x-0 text-center leading-none`} style={{ top: u(1066), fontSize: u(40), color: EMBER, letterSpacing: '0.28em', paddingLeft: '0.28em' }}>{card.title}</div>
        <div aria-hidden="true" className="absolute" style={{ left: u(110), right: u(110), top: u(1150), height: u(2), background: 'rgb(90, 40, 28)' }} />
        {/* BACKER #N */}
        <div aria-hidden="true" className={`${mono.className} absolute inset-x-0 text-center leading-none`} style={{ top: u(1190), fontSize: u(44), color: MUTED, letterSpacing: '0.5em', paddingLeft: '0.5em' }}>BACKER</div>
        <div aria-hidden="true" className={`${display.className} absolute inset-x-0 text-center leading-none`} style={{
          top: u(1250), fontSize: u(250),
          background: 'linear-gradient(180deg, rgb(255, 214, 150) 15%, rgb(255, 94, 40) 95%)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
        }}>#{card.rank}</div>
        {/* who, when, proof */}
        <div aria-hidden="true" className={`${mono.className} absolute inset-x-0 text-center leading-none whitespace-nowrap`} style={{ top: u(1536), fontSize: u(34), letterSpacing: '0.06em' }}>
          {card.playerName.toUpperCase()}&nbsp;&nbsp;·&nbsp;&nbsp;LOCKED {card.locked}
        </div>
        <div aria-hidden="true" className={`${sans.className} absolute inset-x-0 text-center leading-none`} style={{ top: u(1592), fontSize: u(36), color: MUTED, fontWeight: 500 }}>
          Backed at {formatCents(card.priceCents)}&nbsp;&nbsp;·&nbsp;&nbsp;{line}
        </div>
        <div aria-hidden="true" className={`${sans.className} absolute inset-x-0 text-center leading-none`} style={{ top: u(1664), fontSize: u(31), color: 'rgb(236, 150, 120)', fontWeight: 600 }}>
          PERMANENT RECORD — stays on your profile, even if you sell
        </div>
      </div>
    </div>
  );
}
