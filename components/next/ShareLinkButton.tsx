'use client';
import { useState } from 'react';

// Share a NEXT link: the native share sheet on a phone (and in the iPhone app), otherwise copy it. If copying is
// blocked, the link is shown to copy by hand.
export default function ShareLinkButton({ url, title, text, label = 'Share', className, testId }: {
  url: string; title: string; text?: string; label?: string; className?: string; testId?: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  async function share() {
    if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title, text, url }); return; } catch { return; /* dismissed */ }
    }
    try { await navigator.clipboard.writeText(url); setState('copied'); window.setTimeout(() => setState('idle'), 2500); } catch { setState('manual'); }
  }
  return (
    <>
      <button type="button" onClick={share} className={className ?? 'next-btn-ghost px-4 py-2 rounded-[10px] text-[13.5px] font-semibold'} data-testid={testId}>
        {state === 'copied' ? 'Link copied' : label}
      </button>
      {state === 'manual' && (
        <input readOnly value={url} aria-label="Link to copy" onFocus={(e) => e.currentTarget.select()}
          className="text-xs rounded-md px-2 py-1 w-full" style={{ background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border-soft)' }} />
      )}
    </>
  );
}
