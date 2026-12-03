import { ImageResponse } from 'next/og';

// The 1200×630 card shown when a NEXT link is shared (iMessage, WhatsApp, X, Slack…): the wordmark, the
// one-line promise, and the plain facts (free, virtual credits). `eyebrow` swaps the top line, e.g. for an invite.
export function renderShareCard({ eyebrow = 'FREE TO PLAY · VIRTUAL CREDITS', headline = "Discover tomorrow's biggest artists.", sub = 'Prove you found them first.' } = {}): ImageResponse {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72,
        background: 'radial-gradient(900px 500px at 12% -10%, rgba(253,104,68,0.22), transparent 60%), linear-gradient(160deg, #1d1311 0%, #120b0a 60%, #0c0807 100%)',
        color: '#F3F2ED', fontFamily: 'sans-serif' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ display: 'flex', fontSize: 60, fontWeight: 800, letterSpacing: -1 }}>NEXT</div>
            <div style={{ display: 'flex', width: 18, height: 18, borderRadius: 9, background: '#FD6844', marginTop: 22, boxShadow: '0 0 28px #FD6844' }} />
          </div>
          <div style={{ display: 'flex', fontSize: 20, letterSpacing: 3, color: '#FD6844', fontWeight: 700 }}>{eyebrow}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', fontSize: 72, fontWeight: 800, lineHeight: 1.04, letterSpacing: -1.5 }}>{headline}</div>
          <div style={{ display: 'flex', fontSize: 72, fontWeight: 800, lineHeight: 1.04, letterSpacing: -1.5, color: '#FD6844' }}>{sub}</div>
        </div>
        <div style={{ display: 'flex', fontSize: 24, color: '#a89c90' }}>
          Back emerging musicians with free virtual credits. No real money, nothing to buy.
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
