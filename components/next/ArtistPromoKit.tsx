'use client';
import { useState } from 'react';

// The promo kit on an Artist's dashboard (lib/artist-promo.ts): their link (copy / share), its QR code, a story
// image to post, and ready-made posts to copy. Everything points at their NEXT page with ?from=artist, so the
// dashboard can show what the link brought in.
export default function ArtistPromoKit({ artistName, link, qrSvg, imageUrl, posts }: {
  artistName: string; link: string; qrSvg: string; imageUrl: string; posts: { id: string; label: string; text: string }[];
}) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(key: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 1800); } catch { /* shown on screen to copy by hand */ }
  }
  async function share() {
    try {
      if (navigator.share) { await navigator.share({ title: `${artistName} on NEXT`, url: link }); return; }
    } catch { return; }
    await copy('link', link);
  }
  const muted = { color: 'var(--text-muted)' };
  return (
    <section aria-labelledby="promo-kit" className="next-card p-5 sm:p-6 flex flex-col gap-5" data-testid="promo-kit">
      <div>
        <h2 id="promo-kit" className="font-display font-bold text-lg m-0">Promote your page</h2>
        <p className="m-0 mt-1 text-[13px]" style={muted}>Send fans here to follow you and back you. Anyone who comes through your link is counted below — you see how many, never who.</p>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-xs font-semibold" style={muted}>Your link</span>
        <div className="flex gap-2 flex-wrap">
          <code data-testid="promo-link" className="flex-1 min-w-0 truncate rounded-[10px] px-3.5 py-2.5 text-[13px]" style={{ background: 'var(--bg)', border: '1px solid var(--border-soft)' }}>{link}</code>
          <button type="button" onClick={() => copy('link', link)} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">{copied === 'link' ? 'Copied' : 'Copy'}</button>
          <button type="button" onClick={share} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold">Share</button>
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-[auto_1fr] items-start">
        <div className="flex flex-col gap-2 items-start">
          <span className="text-xs font-semibold" style={muted}>Story image</span>
          {/* eslint-disable-next-line @next/next/no-img-element -- generated PNG from our own route */}
          <img src={imageUrl} alt={`Story image: back ${artistName} on NEXT, with a QR code to your page`} width={180} height={320}
            className="rounded-[12px] border" style={{ borderColor: 'var(--border-soft)', background: 'var(--bg)' }} data-testid="promo-image" />
          <a href={`${imageUrl}?download=1`} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold" download>Download for your story</a>
        </div>
        <div className="flex flex-col gap-2 items-start">
          <span className="text-xs font-semibold" style={muted}>QR code (for flyers, merch, a screen at a show)</span>
          <div className="w-[160px] h-[160px] rounded-[12px] p-2" style={{ background: 'rgb(243, 242, 237)' }} data-testid="promo-qr"
            // the SVG is generated on our server from the link above (qrcode), never from user input
            dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <a href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`} download={`${artistName.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-next-qr.svg`}
            className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Download QR</a>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <span className="text-xs font-semibold" style={muted}>Ready-made posts</span>
        {posts.map((p) => (
          <div key={p.id} className="rounded-[12px] p-3.5 flex flex-col gap-2" style={{ background: 'var(--bg)', border: '1px solid var(--border-soft)' }} data-testid={`promo-post-${p.id}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-faint)' }}>{p.label}</span>
              <button type="button" onClick={() => copy(p.id, p.text)} className="next-btn-ghost px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold">{copied === p.id ? 'Copied' : 'Copy'}</button>
            </div>
            <p className="m-0 text-[13.5px] leading-relaxed whitespace-pre-wrap">{p.text}</p>
          </div>
        ))}
        <p className="m-0 text-[12px]" style={{ color: 'var(--text-faint)' }}>
          Keep it straight with fans (Artist Terms §5): NEXT is a game with virtual Credits — don&apos;t say backing you will make anyone money.
        </p>
      </div>
    </section>
  );
}
