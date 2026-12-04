'use client';
import { useState } from 'react';

// An Artist applicant's bio code (lib/artist-signup.ts): shown right after they apply and in the banner while they
// wait. They paste it into their YouTube channel description or Instagram bio, then tap "I've added it": YouTube is
// checked on the spot; anything else a Scout checks by eye.
export default function VerificationCode({ code, verified: initiallyVerified = false, compact = false }: { code: string; verified?: boolean; compact?: boolean }) {
  const [verified, setVerified] = useState(initiallyVerified);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  async function copy() {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* the code is on screen to type */ }
  }
  async function check() {
    setBusy(true);
    setNote('');
    const res = await fetch('/api/next/account-type/check-code', { method: 'POST' }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) { setNote(data?.error ?? 'Couldn’t check just now — try again.'); return; }
    if (data.verified) setVerified(true);
    else setNote(data.note ?? 'Not found yet.');
  }

  return (
    <div data-testid="verification-code" className={`rounded-[12px] ${compact ? 'p-3' : 'p-4'} flex flex-col gap-2.5`} style={{ background: 'var(--bg)', border: '1px solid var(--ember-line)' }}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="font-mono font-semibold tracking-[0.08em] text-[20px]" style={{ color: 'var(--ember)' }} data-testid="verification-code-value">{code}</span>
        {verified ? (
          <span className="text-[12.5px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--up)' }} data-testid="verification-done">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
            Verified
          </span>
        ) : (
          <button type="button" onClick={copy} className="next-btn-ghost px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold">{copied ? 'Copied' : 'Copy'}</button>
        )}
      </div>
      {verified ? (
        <p className="m-0 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>We found your code — that part&apos;s done. You can take it out of your bio once you&apos;re approved.</p>
      ) : (
        <>
          <ol className="m-0 pl-4 text-[12.5px] leading-relaxed flex flex-col gap-0.5" style={{ color: 'var(--text-muted)' }}>
            <li>Add this code anywhere in your <strong style={{ color: 'var(--text)' }}>YouTube channel description</strong> or <strong style={{ color: 'var(--text)' }}>Instagram bio</strong>.</li>
            <li>Tap <em>I&apos;ve added it</em>. YouTube is checked right away; Instagram is checked by our team.</li>
          </ol>
          <div className="flex items-center gap-3 flex-wrap">
            <button type="button" onClick={check} disabled={busy} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold">{busy ? 'Checking…' : 'I’ve added it'}</button>
            {note && <span role="status" className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>{note}</span>}
          </div>
        </>
      )}
    </div>
  );
}
