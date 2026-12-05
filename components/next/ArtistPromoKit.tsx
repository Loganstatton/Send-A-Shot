'use client';
import { useState } from 'react';

// The promo kit on an Artist's dashboard (lib/artist-promo.ts): their link (copy / share), its QR code, a story
// image to post, and ready-made posts to copy. Everything points at their NEXT page with ?from=artist, so the
// dashboard can show what the link brought in.
export default function ArtistPromoKit({ artistName, link, qrUrl, imageUrl, posts }: {
  artistName: string; link: string; qrUrl: string; imageUrl: string; posts: { id: string; label: string; text: string }[];
}) {
  const [copied, setCopied] = useState<string | null>(null);
  // Which item couldn't be copied (the browser refused the clipboard): say so, and select it to copy by hand.
  const [manual, setManual] = useState<string | null>(null);
  async function copy(key: string, text: string, el?: HTMLElement | null) {
    try {
      await navigator.clipboard.writeText(text);
      setManual(null); setCopied(key); setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null); setManual(key);
      if (el) { const range = document.createRange(); range.selectNodeContents(el); const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range); }
    }
  }
  async function share() {
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: `${artistName} on NEXT`, url: link }); } catch { /* dismissed */ }
      return;
    }
    await copy('link', link, document.getElementById('promo-link-text'));
  }
  const manualNote = (key: string) => manual === key && (
    <span role="status" className="text-[12px]" style={{ color: 'var(--text-muted)' }}>Your browser blocked copying — it&apos;s selected, copy it by hand.</span>
  );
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
          <code id="promo-link-text" data-testid="promo-link" className="flex-1 min-w-0 truncate rounded-[10px] px-3.5 py-2.5 text-[13px] select-all" style={{ background: 'var(--bg)', border: '1px solid var(--border-soft)' }}>{link}</code>
          <button type="button" onClick={() => copy('link', link, document.getElementById('promo-link-text'))} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">{copied === 'link' ? 'Copied' : 'Copy'}</button>
          <button type="button" onClick={share} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold">Share</button>
        </div>
        {manualNote('link')}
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
          {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG from our own route */}
          <img src={qrUrl} alt={`QR code for ${artistName}'s NEXT link`} width={160} height={160} className="rounded-[12px]" data-testid="promo-qr" />
          <a href={`${qrUrl}?download=1`} download className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Download QR</a>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <span className="text-xs font-semibold" style={muted}>Ready-made posts</span>
        {posts.map((p) => (
          <div key={p.id} className="rounded-[12px] p-3.5 flex flex-col gap-2" style={{ background: 'var(--bg)', border: '1px solid var(--border-soft)' }} data-testid={`promo-post-${p.id}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-faint)' }}>{p.label}</span>
              <button type="button" onClick={() => copy(p.id, p.text, document.getElementById(`promo-post-text-${p.id}`))} className="next-btn-ghost px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold">{copied === p.id ? 'Copied' : 'Copy'}</button>
            </div>
            <p id={`promo-post-text-${p.id}`} className="m-0 text-[13.5px] leading-relaxed whitespace-pre-wrap">{p.text}</p>
            {manualNote(p.id)}
          </div>
        ))}
        <p className="m-0 text-[12px]" style={{ color: 'var(--text-faint)' }}>
          Keep it straight with fans (Artist Terms §5): NEXT is a game with virtual Credits — don&apos;t say backing you will make anyone money.
        </p>
      </div>
    </section>
  );
}
