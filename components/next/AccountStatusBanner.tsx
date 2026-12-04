'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import VerificationCode from './VerificationCode';

// Under the header while an Artist or Scout application is open, or after one was turned down (lib/account-types.ts).
// A turned-down applicant gets one choice here: become a Trader, which is final too.
export default function AccountStatusBanner({ kind, status, note, code, verified = false }: {
  kind: 'artist' | 'scout'; status: 'pending' | 'rejected'; note?: string | null; code?: string | null; verified?: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = kind === 'artist' ? 'Artist' : 'Scout';

  async function becomeTrader() {
    setBusy(true);
    setError('');
    const res = await fetch('/api/next/account-type', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'trader' }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setError((await res?.json().catch(() => null))?.error ?? 'Something went wrong — try again.'); return; }
    router.refresh();
  }

  return (
    <div role="status" data-testid="account-status-banner" className="max-w-[1280px] mx-auto px-5 sm:px-8 md:px-12 pt-4">
      <div className="rounded-[12px] px-4 py-3 text-[13.5px] flex flex-wrap items-center gap-x-4 gap-y-2"
        style={{ background: 'var(--surface-2)', border: '1px solid var(--border-soft)', color: 'var(--text-muted)' }}>
        {status === 'pending' ? (
          <div className="flex flex-col gap-3 w-full">
            <span>
              <strong style={{ color: 'var(--text)' }}>Your {label} application is being reviewed.</strong> You can browse and listen meanwhile — {label} accounts don’t trade.
              {kind === 'artist' && code && !verified && <> First, put your code in your bio:</>}
            </span>
            {kind === 'artist' && code && <div className="max-w-[460px]"><VerificationCode code={code} verified={verified} compact /></div>}
          </div>
        ) : (
          <>
            <span className="flex-1 min-w-[240px]">
              <strong style={{ color: 'var(--text)' }}>Your {label} application wasn’t approved.</strong>
              {note ? <> Our team said: “{note}”</> : null} You can become a Trader instead — that choice is final.
            </span>
            {!confirming ? (
              <button type="button" onClick={() => setConfirming(true)} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold">Become a Trader</button>
            ) : (
              <span className="flex items-center gap-2">
                <span>Become a Trader for good?</span>
                <button type="button" onClick={() => setConfirming(false)} className="next-btn-ghost px-3 py-1.5 rounded-[9px] text-[13px] font-semibold">Cancel</button>
                <button type="button" disabled={busy} onClick={becomeTrader} className="next-btn-primary px-3 py-1.5 rounded-[9px] text-[13px] font-bold">{busy ? 'Saving…' : 'Yes'}</button>
              </span>
            )}
            {error && <span role="alert" style={{ color: 'var(--down)' }}>{error}</span>}
          </>
        )}
      </div>
    </div>
  );
}
