'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

// The "···" menu on someone else's profile: block / unblock them, or report the profile (its photo, name or bio)
// to staff (lib/profile-social.ts). Blocking asks to confirm and says what it does.
export default function ProfileMenu({ profileId, name, initiallyBlocked, signedIn }: { profileId: number; name: string; initiallyBlocked: boolean; signedIn: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'menu' | 'block' | 'report' | 'done'>('menu');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (!signedIn) return null;

  async function setBlocked(block: boolean) {
    setBusy(true);
    const res = await fetch(`/api/next/profile-block/${profileId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ block }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setNote('Something went wrong — try again.'); return; }
    setOpen(false); setStep('menu'); router.refresh();
  }
  async function sendReport() {
    setBusy(true);
    const res = await fetch('/api/next/profile-reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'profile', id: profileId, reason }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setNote('Something went wrong — try again.'); return; }
    setStep('done');
  }

  return (
    <div className="relative" ref={ref}>
      <button type="button" aria-label={`More options for ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(!open); setStep('menu'); setNote(''); }}
        className="next-btn-ghost w-10 h-10 rounded-full flex items-center justify-center" data-testid="profile-menu">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 z-30 w-[280px] next-card p-3 flex flex-col gap-2 text-[13.5px]" style={{ background: 'var(--surface)' }}>
          {step === 'menu' && (<>
            {initiallyBlocked
              ? <button role="menuitem" type="button" disabled={busy} onClick={() => setBlocked(false)} className="text-left px-3 py-2 rounded-[8px] hover:bg-[var(--surface-2)]">Unblock {name}</button>
              : <button role="menuitem" type="button" onClick={() => setStep('block')} className="text-left px-3 py-2 rounded-[8px] hover:bg-[var(--surface-2)]" style={{ color: 'var(--down)' }}>Block {name}</button>}
            <button role="menuitem" type="button" onClick={() => setStep('report')} className="text-left px-3 py-2 rounded-[8px] hover:bg-[var(--surface-2)]">Report profile</button>
          </>)}
          {step === 'block' && (<>
            <p className="m-0" style={{ color: 'var(--text-muted)' }}>
              Block <strong style={{ color: 'var(--text)' }}>{name}</strong>? You&apos;ll stop following each other, and neither of you will see the other&apos;s
              posts, comments or Takes, or be able to follow, like or comment. They aren&apos;t told.
            </p>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setStep('menu')} className="next-btn-ghost px-3 py-1.5 rounded-[8px] text-[13px] font-semibold">Cancel</button>
              <button type="button" disabled={busy} onClick={() => setBlocked(true)} className="px-3 py-1.5 rounded-[8px] text-[13px] font-bold" style={{ background: 'var(--down)', color: 'white' }}>Block</button>
            </div>
          </>)}
          {step === 'report' && (<>
            <label htmlFor="report-profile-reason" className="m-0" style={{ color: 'var(--text-muted)' }}>What&apos;s wrong with this profile&apos;s photo, name or bio?</label>
            <textarea id="report-profile-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-[8px] px-3 py-2 text-[13px] outline-none"
              style={{ border: '1px solid var(--border-soft)', background: 'var(--bg)', color: 'var(--text)' }} placeholder="For example: impersonation, offensive photo" />
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setStep('menu')} className="next-btn-ghost px-3 py-1.5 rounded-[8px] text-[13px] font-semibold">Cancel</button>
              <button type="button" disabled={busy} onClick={sendReport} className="next-btn-primary px-3 py-1.5 rounded-[8px] text-[13px] font-bold">Send report</button>
            </div>
          </>)}
          {step === 'done' && <p role="status" className="m-0" style={{ color: 'var(--text-muted)' }}>Thanks — our team will look at this profile.</p>}
          {note && <p role="alert" className="m-0 text-[12.5px]" style={{ color: 'var(--down)' }}>{note}</p>}
        </div>
      )}
    </div>
  );
}
