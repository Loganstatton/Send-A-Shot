'use client';
import { useEffect, useState } from 'react';

// "Run a scan" on New Candidates, with something to watch while it runs (a scan takes up to a minute or two):
// a radar sweeping over blips, the searches it's working through, and the step it's on. When the result comes back,
// the real numbers play out as a funnel — videos searched, what got filtered and why, and how many new artists made
// it — before you open the queue. Nothing shown while scanning is a made-up count: the numbers only appear once the
// server has sent them.

type Breakdown = Partial<Record<'notOfficialRelease' | 'belowMinViews' | 'noSubscriberCount' | 'subscriberOutOfBand' | 'duplicateSoundchartsMatch'
  | 'notAnArtistChannel' | 'establishedChannel' | 'outsideUs' | 'aiGenerated', number>>;
type ScanResult = { searchedCount: number; candidatesFound: number; insertFailedCount?: number; lastInsertError?: string; rejectionBreakdown?: Breakdown };

const SEARCHES: Record<'genres' | 'scenes', string[]> = {
  genres: ['hip hop rap', 'pop', 'r&b', 'country', 'rock alternative', 'electronic'].flatMap((g) => [`${g} music`, `${g} "official music video"`, `${g} "official audio"`]),
  scenes: ['atlanta rapper', 'houston rapper', 'detroit rapper', 'atlanta r&b singer', 'nashville singer songwriter', 'texas country artist',
    'los angeles pop singer', 'los angeles indie band', 'brooklyn indie artist'].map((q) => `${q} new song`),
};
// Where the radar's blips light up (percent of the dish), each on its own beat of the sweep.
const BLIPS: [number, number][] = [[68, 22], [30, 30], [74, 62], [22, 66], [50, 78], [58, 42]];
const STEPS = ['Searching YouTube', 'Reading channels', 'Skipping fan pages, reposts and AI', 'Keeping it American', 'Ranking what\'s left'];
const REASONS: [keyof Breakdown, string][] = [
  ['outsideUs', 'Outside the US'], ['notAnArtistChannel', 'Not an artist\'s own channel'], ['aiGenerated', 'AI-generated'],
  ['notOfficialRelease', 'Not an official release'], ['belowMinViews', 'Too few views'], ['establishedChannel', 'Already established'],
  ['subscriberOutOfBand', 'Channel too small or too big'], ['noSubscriberCount', 'No subscriber count'], ['duplicateSoundchartsMatch', 'Already tracked'],
];

export default function YoutubeScanButton() {
  const [running, setRunning] = useState<null | 'genres' | 'scenes'>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: 'genres' | 'scenes') {
    setRunning(kind);
    setResult(null);
    setError(null);
    try {
      const res = await fetch('/api/discovery/scan-youtube', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'scenes' ? { genres: ['scenes'] } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Scan failed');
      setResult(data);
    } catch (err: any) {
      setError(err.message ?? 'Scan failed.');
    } finally {
      setRunning(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" className="btn btn-primary text-sm" disabled={running != null} onClick={() => run('genres')}>🎥 Scan by genre</button>
        <button type="button" className="btn text-sm" disabled={running != null} onClick={() => run('scenes')}>📍 Scan US city scenes</button>
      </div>
      {running && <ScanRadar kind={running} />}
      {result && <ScanFunnel result={result} />}
      {error && <p role="alert" className="text-sm m-0" style={{ color: 'var(--down)' }}>{error}</p>}
    </div>
  );
}

function ScanRadar({ kind }: { kind: 'genres' | 'scenes' }) {
  const searches = SEARCHES[kind];
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 900); return () => clearInterval(t); }, []);
  const step = STEPS[Math.min(STEPS.length - 1, Math.floor(tick / 8))];
  return (
    <div className="scan-panel card flex items-center gap-5 flex-wrap" role="status" aria-live="polite" data-testid="scan-radar">
      <div className="scan-radar" aria-hidden="true">
        <div className="scan-sweep" />
        {BLIPS.map(([left, top], i) => <span key={i} className="scan-blip" style={{ left: `${left}%`, top: `${top}%`, ['--i' as string]: i }} />)}
      </div>
      <div className="min-w-0 flex-1 flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{step}<span className="scan-dots" aria-hidden="true" /></span>
        <span className="num text-xs truncate" style={{ color: 'var(--text-faint)' }}>
          Searching: <span style={{ color: 'var(--accent)' }}>{searches[tick % searches.length]}</span>
        </span>
        <span className="text-xs" style={{ color: 'var(--text-faint)' }}>Takes a minute or two. Keep this page open.</span>
      </div>
    </div>
  );
}

// Counts up to n over about a second (instantly when the viewer prefers less motion).
function useCountUp(n: number, delayMs = 0) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setV(n); return; }
    let raf = 0; const start = performance.now() + delayMs;
    const frame = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / 1000));
      setV(Math.round(n * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [n, delayMs]);
  return v;
}

function ScanFunnel({ result }: { result: ScanResult }) {
  const r = result.rejectionBreakdown ?? {};
  const reasons = REASONS.map(([k, label]) => [label, r[k] ?? 0] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const maxReason = Math.max(1, ...reasons.map(([, n]) => n));
  const searched = useCountUp(result.searchedCount);
  const found = useCountUp(result.candidatesFound, 300 + reasons.length * 120);
  return (
    <div className="scan-panel card flex flex-col gap-4" role="status" data-testid="scan-result">
      <div className="flex items-end gap-6 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-[0.06em]" style={{ color: 'var(--text-faint)' }}>Videos searched</div>
          <div className="num text-2xl font-bold">{searched.toLocaleString('en-US')}</div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-[0.06em]" style={{ color: 'var(--text-faint)' }}>New artists to review</div>
          <div className="num text-4xl font-bold scan-found" style={{ color: result.candidatesFound > 0 ? 'var(--up)' : 'var(--text-muted)' }}>{found}</div>
        </div>
      </div>
      {reasons.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs" style={{ color: 'var(--text-faint)' }}>Filtered out</div>
          {reasons.map(([label, n], i) => (
            <div key={label} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-2 text-xs">
              <span className="truncate" style={{ color: 'var(--text-muted)' }}>{label}</span>
              <span className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--surface-2)' }}>
                <span className="scan-bar block h-full rounded-full" style={{ width: `${(n / maxReason) * 100}%`, background: 'var(--down)', animationDelay: `${i * 120}ms` }} />
              </span>
              <span className="num w-10 text-right" style={{ color: 'var(--text-muted)' }}>{n}</span>
            </div>
          ))}
        </div>
      )}
      {(result.insertFailedCount ?? 0) > 0 && (
        <p className="text-xs m-0" style={{ color: 'var(--down)' }}>{result.insertFailedCount} qualified but failed to save{result.lastInsertError ? ` (${result.lastInsertError})` : ''}.</p>
      )}
      <div>
        {/* A full reload: Next's client cache can keep showing the old queue right after the scan's POST. */}
        <button type="button" className="btn btn-primary text-sm" onClick={() => window.location.reload()}>
          {result.candidatesFound > 0 ? `Show the ${result.candidatesFound} new artist${result.candidatesFound === 1 ? '' : 's'}` : 'Refresh the queue'}
        </button>
      </div>
    </div>
  );
}
