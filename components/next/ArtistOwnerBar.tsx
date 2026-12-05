'use client';
import Link from 'next/link';
import { useState } from 'react';

// On an Artist's own NEXT page: this page is their profile and their stock in one, so it's the link they share.
export default function ArtistOwnerBar({ artistId, artistName }: { artistId: number; artistName: string }) {
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  async function copy() {
    const url = `${window.location.origin}/next/artists/${artistId}?from=artist`;   // their share link (lib/artist-promo.ts)
    if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: `${artistName} on NEXT`, url }); } catch { /* dismissed */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setBlocked(false); setCopied(true); setTimeout(() => setCopied(false), 1800);
    } catch {
      setBlocked(true);   // the browser refused the clipboard: the dashboard has the link to copy by hand
    }
  }
  return (
    <div data-testid="artist-owner-bar" className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3 rounded-2xl border"
      style={{ background: 'linear-gradient(120deg, var(--ember-dim), transparent 75%), var(--surface)', borderColor: 'var(--ember-line)' }}>
      <p className="m-0 text-[13.5px] flex-1 min-w-[220px]" style={{ color: 'var(--text-muted)' }}>
        <strong style={{ color: 'var(--text)' }}>This is your page.</strong> Fans follow you, read your posts and back you here — share it wherever they are.
      </p>
      {blocked && (
        <p role="status" className="m-0 w-full text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
          Your browser blocked copying. Your link is on your <Link href={`/next/my-artist/${artistId}`} className="underline">dashboard</Link>.
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={copy} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold">{copied ? 'Link copied' : 'Share your page'}</button>
        <Link href={`/next/my-artist/${artistId}`} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Dashboard</Link>
      </div>
    </div>
  );
}
