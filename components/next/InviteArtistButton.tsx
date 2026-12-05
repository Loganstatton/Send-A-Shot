'use client';
import { useState } from 'react';

// Shares the For artists page (/next/for-artists): the native share sheet on a phone (and in the iPhone app),
// otherwise copies the link. If copying is blocked, the link is shown to copy by hand.
export default function InviteArtistButton({ url, className = 'next-btn-ghost px-5 py-2.5 rounded-[10px] text-sm font-semibold' }: { url: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  async function share() {
    const text = 'NEXT lists artists who join themselves. Fans back you early with free virtual Credits, and your first 10 backers get Founding Edition cards.';
    if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'Put your music on NEXT', text, url }); return; } catch { return; /* dismissed */ }
    }
    try { await navigator.clipboard.writeText(url); setState('copied'); } catch { setState('manual'); }
  }
  return (
    <span className="inline-flex flex-col items-center gap-1.5">
      <button type="button" onClick={share} className={className} data-testid="invite-artist">
        {state === 'copied' ? 'Link copied' : 'Share with an artist'}
      </button>
      {state === 'manual' && (
        <input readOnly value={url} aria-label="Link to share with an artist" onFocus={(e) => e.currentTarget.select()}
          className="text-xs rounded-md px-2 py-1 w-[260px] max-w-full" style={{ background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border-soft)' }} />
      )}
    </span>
  );
}
