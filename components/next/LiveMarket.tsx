'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

// Phase 2 (polling — the production instance is the free tier, so no streaming). Every few seconds this
// asks /api/next/market/pulse whether anything in the market changed (a trade, a listing, a depth change, a
// pause). Only when it did does the page re-render, from the same database queries as a fresh load: prices,
// quotes, the tape, charts, the player's own balance and holdings. Nothing on screen is ever guessed or
// updated ahead of the server. Typed amounts and open dialogs keep their state across a re-render.
export default function LiveMarket({
  artistId, initialFingerprint, intervalMs = 7000, initiallyHalted = false,
}: { artistId?: number; initialFingerprint: string; intervalMs?: number; initiallyHalted?: boolean }) {
  const router = useRouter();
  const fingerprint = useRef(initialFingerprint);
  const [lastOk, setLastOk] = useState<number>(() => Date.now());
  const [failing, setFailing] = useState(false);
  const [halted, setHalted] = useState(initiallyHalted);
  const [, setTick] = useState(0);

  useEffect(() => { fingerprint.current = initialFingerprint; }, [initialFingerprint]);
  useEffect(() => { setHalted(initiallyHalted); }, [initiallyHalted]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const url = `/api/next/market/pulse${artistId != null ? `?artist=${artistId}` : ''}`;
    const schedule = () => { if (!stopped) timer = setTimeout(poll, document.hidden ? Math.max(30_000, intervalMs) : intervalMs); };
    async function poll() {
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const p = (await r.json()) as { fingerprint: string; artist?: { halted: boolean } };
        setLastOk(Date.now()); setFailing(false);
        if (p.artist) setHalted(p.artist.halted);
        if (p.fingerprint !== fingerprint.current) { fingerprint.current = p.fingerprint; router.refresh(); }
      } catch {
        setFailing(true);
      }
      schedule();
    }
    schedule();
    const onVisible = () => { if (!document.hidden) { clearTimeout(timer); poll(); } };
    document.addEventListener('visibilitychange', onVisible);
    const clock = setInterval(() => setTick((t) => t + 1), 1000);
    return () => { stopped = true; clearTimeout(timer); clearInterval(clock); document.removeEventListener('visibilitychange', onVisible); };
  }, [artistId, intervalMs, router]);

  const secs = Math.max(0, Math.round((Date.now() - lastOk) / 1000));
  const label = halted ? 'Paused for a market check' : failing ? 'Reconnecting…' : secs < 5 ? 'Updated just now' : `Updated ${secs}s ago`;
  const color = halted ? 'var(--down)' : failing ? 'var(--gold)' : 'var(--up)';
  return (
    <span role="status" aria-live="polite" data-testid="market-status" className="inline-flex items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--text-faint)' }}>
      <span aria-hidden className="inline-block w-[7px] h-[7px] rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}
