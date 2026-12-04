'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NextMarketRow, ScoreChange } from '@/lib/types';
import { changePctForWindow as sharedChangePctForWindow, changePctSinceListing, marketSentiment } from '@/lib/next-market';
import { track } from '@/lib/track';
import { matchesGenrePrefs } from '@/lib/genre-match';
import ArtistCard, { SinceWatched } from '@/components/next/ArtistCard';
import ArtistRow from '@/components/next/ArtistRow';

export type SortMode = 'score' | 'gain' | 'loss' | 'new' | 'gap' | 'watched' | 'backed' | 'fewest' | 'trending' | 'momentum';

const SORT_LABELS: Record<SortMode, string> = {
  score: 'NEXT Score',
  gain: 'Biggest price gain',
  loss: 'Biggest price loss',
  new: 'Newest artist',
  gap: 'Biggest Score-vs-Price gap',
  watched: 'Most watched',
  backed: 'Most backed',
  fewest: 'Fewest backers (be early)',
  trending: 'Trending today',
  // "Momentum" and "NEXT Score change" are the same underlying number in
  // this codebase — see momentumStatus() in lib/scoring.ts and its use in
  // the internal Screener, where "momentum" already means exactly this:
  // Breakout Score change since the previous snapshot.
  momentum: 'Momentum (Score change)',
};
const SORT_MODES = Object.keys(SORT_LABELS) as SortMode[];

// Thin row-shaped wrappers around lib/next-market.ts's shared formulas —
// same math the Market Activity page's "biggest movers" list now uses too.
function changePctForWindow(row: NextMarketRow, hours: number): number {
  return sharedChangePctForWindow(row.priceCents, row.priceHistory, hours);
}

function changePctFor(row: NextMarketRow): number {
  return changePctSinceListing(row.priceCents, row.priceHistory);
}

type RangeFilter = { min: string; max: string };
const EMPTY_RANGE: RangeFilter = { min: '', max: '' };

// Sentinel genre value for the "For you" filter (no real genre is spelled
// with a leading NUL).
const FOR_YOU = '\u0000for-you';
// Below this many matching artists, opening on "For you" would hide most
// of a small roster, so Discover opens on All instead.
const FOR_YOU_MIN_ARTISTS = 3;

function inRange(value: number | null | undefined, range: RangeFilter): boolean {
  if (value == null) return range.min === '' && range.max === '';
  if (range.min !== '' && value < Number(range.min)) return false;
  if (range.max !== '' && value > Number(range.max)) return false;
  return true;
}

export default function DiscoverGrid({
  rows,
  watchedIds = [],
  watchCounts = {},
  backerCounts = {},
  scoreChanges = {},
  sinceWatchedByArtist = {},
  emptyMessage = 'No artists match these filters yet.',
  genrePrefs = [],
  initialSort,
  initialScoutsHigher = false,
}: {
  rows: NextMarketRow[];
  watchedIds?: number[];
  watchCounts?: Record<number, number>;
  backerCounts?: Record<number, number>;
  scoreChanges?: Record<number, ScoreChange>;
  // Watchlist-only: when this artist was added and what Score/Price looked
  // like then, keyed by artist id. Undefined/empty on Discover, where
  // "since you added" doesn't apply.
  sinceWatchedByArtist?: Record<number, SinceWatched>;
  emptyMessage?: string;
  // Genres the player picked (onboarding or Settings). Adds a "For you"
  // filter, which is on by default when it has enough artists to show.
  genrePrefs?: string[];
  // Set from Discover's URL (?sort=…, ?view=scouts-higher) so other pages
  // can link straight to a filtered view.
  initialSort?: string;
  initialScoutsHigher?: boolean;
}) {
  const watchedSet = useMemo(() => new Set(watchedIds), [watchedIds]);
  const genres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      if (!row.artist.genre) continue;
      counts.set(row.artist.genre, (counts.get(row.artist.genre) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([genre]) => genre).slice(0, 6);
  }, [rows]);

  const forYouCount = useMemo(() => rows.filter((r) => matchesGenrePrefs(r.artist.genre, genrePrefs)).length, [rows, genrePrefs]);
  const [genre, setGenre] = useState<string | null>(forYouCount >= FOR_YOU_MIN_ARTISTS && !initialSort && !initialScoutsHigher ? FOR_YOU : null);
  const [signalOnly, setSignalOnly] = useState(initialScoutsHigher);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [sort, setSort] = useState<SortMode>(initialSort && initialSort in SORT_LABELS ? (initialSort as SortMode) : 'score');
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [scoreRange, setScoreRange] = useState<RangeFilter>(EMPTY_RANGE);
  const [priceRange, setPriceRange] = useState<RangeFilter>(EMPTY_RANGE);

  const activeRangeCount = [scoreRange, priceRange].filter((r) => r.min !== '' || r.max !== '').length;

  // Debounced, not per-keystroke — logs once ~600ms after the user stops
  // typing a non-empty term, skipping the mount itself (isFirstRun guard
  // below) so loading the page with an empty search box never counts.
  const isFirstSearchRun = useRef(true);
  useEffect(() => {
    if (isFirstSearchRun.current) { isFirstSearchRun.current = false; return; }
    if (search.trim() === '') return;
    const timeout = setTimeout(() => track('search_used', { term: search.trim() }), 600);
    return () => clearTimeout(timeout);
  }, [search]);

  const hotSignalId = useMemo(() => {
    let best: { id: number; diff: number } | null = null;
    for (const row of rows) {
      const s = marketSentiment(row.score, row.priceCents, row.artist.next_listing_rule);
      if (s.tone === 'undervalued' && (!best || s.diff > best.diff)) best = { id: row.artist.id, diff: s.diff };
    }
    return best?.id ?? null;
  }, [rows]);

  const visible = useMemo(() => {
    let list = rows;
    const term = search.trim().toLowerCase();
    if (term) list = list.filter((r) => r.artist.name.toLowerCase().includes(term));
    if (genre === FOR_YOU) list = list.filter((r) => matchesGenrePrefs(r.artist.genre, genrePrefs));
    else if (genre) list = list.filter((r) => r.artist.genre === genre);
    if (signalOnly) list = list.filter((r) => marketSentiment(r.score, r.priceCents, r.artist.next_listing_rule).tone === 'undervalued');
    if (watchlistOnly) list = list.filter((r) => watchedSet.has(r.artist.id));
    if (scoreRange.min !== '' || scoreRange.max !== '') list = list.filter((r) => inRange(r.score, scoreRange));
    if (priceRange.min !== '' || priceRange.max !== '') list = list.filter((r) => inRange(r.priceCents / 100, priceRange));

    const sorted = [...list];
    switch (sort) {
      case 'score': sorted.sort((a, b) => b.score - a.score); break;
      case 'gain': sorted.sort((a, b) => changePctFor(b) - changePctFor(a)); break;
      case 'loss': sorted.sort((a, b) => changePctFor(a) - changePctFor(b)); break;
      case 'new': sorted.sort((a, b) => (b.artist.created_at > a.artist.created_at ? 1 : -1)); break;
      case 'gap': sorted.sort((a, b) => Math.abs(marketSentiment(b.score, b.priceCents, b.artist.next_listing_rule).diff) - Math.abs(marketSentiment(a.score, a.priceCents, a.artist.next_listing_rule).diff)); break;
      case 'watched': sorted.sort((a, b) => (watchCounts[b.artist.id] ?? 0) - (watchCounts[a.artist.id] ?? 0)); break;
      case 'backed': sorted.sort((a, b) => (backerCounts[b.artist.id] ?? 0) - (backerCounts[a.artist.id] ?? 0)); break;
      case 'fewest': sorted.sort((a, b) => (backerCounts[a.artist.id] ?? 0) - (backerCounts[b.artist.id] ?? 0) || b.score - a.score); break;
      case 'trending': sorted.sort((a, b) => changePctForWindow(b, 24) - changePctForWindow(a, 24)); break;
      case 'momentum': sorted.sort((a, b) => (scoreChanges[b.artist.id]?.changeAbs ?? -Infinity) - (scoreChanges[a.artist.id]?.changeAbs ?? -Infinity)); break;
    }
    return sorted;
  }, [rows, genre, genrePrefs, signalOnly, watchlistOnly, scoreRange, priceRange, sort, search, watchedSet, watchCounts, backerCounts, scoreChanges]);

  const chip = (active: boolean) => `next-pill ${active ? 'next-pill-active' : ''}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px] max-w-[360px]">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--text-faint)" strokeWidth={2} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
            <circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" strokeLinecap="round" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search artists"
            placeholder="Search artists…"
            className="w-full pl-9 pr-3 py-2 rounded-lg text-sm border"
            style={{ background: 'var(--surface)', borderColor: 'var(--border-soft)', color: 'var(--text)' }}
          />
        </div>
        <select
          aria-label="Sort artists"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as SortMode);
            track('filter_used', { filter: 'sort', value: e.target.value });
          }}
          className="px-3 py-2 rounded-lg text-sm border"
          style={{ background: 'var(--surface)', borderColor: 'var(--border-soft)', color: 'var(--text)' }}
        >
          {SORT_MODES.map((m) => <option key={m} value={m}>{SORT_LABELS[m]}</option>)}
        </select>
      </div>

      <div className="next-chip-row flex items-center gap-2.5 md:flex-wrap -mx-5 px-5 sm:mx-0 sm:px-0">
        <button type="button" aria-pressed={genre === null} onClick={() => setGenre(null)} className={chip(genre === null)}>All</button>
        {forYouCount > 0 && (
          <button
            type="button"
            aria-pressed={genre === FOR_YOU}
            title={`Your genres: ${genrePrefs.join(', ')}`}
            onClick={() => { setGenre(FOR_YOU); track('filter_used', { filter: 'genre', value: 'for_you' }); }}
            className={chip(genre === FOR_YOU)}
          >
            For you
          </button>
        )}
        {genres.map((g) => (
          <button key={g} type="button" aria-pressed={genre === g} onClick={() => { setGenre(g); track('filter_used', { filter: 'genre', value: g }); }} className={chip(genre === g)}>{g}</button>
        ))}
        <div className="hidden sm:block w-px h-[22px] mx-1" style={{ background: 'var(--border-soft)' }} />
        <button
          type="button"
          onClick={() => {
            // Computed outside the updater deliberately — a side effect
            // inside a setState functional updater runs twice under
            // React 18 StrictMode in dev (only one result is committed,
            // but track() would still fire twice).
            const next = !signalOnly;
            setSignalOnly(next);
            if (next) track('filter_used', { filter: 'undervalued' });
          }}
          aria-pressed={signalOnly}
          className={signalOnly ? 'next-pill next-pill-signal' : 'next-pill'}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={signalOnly ? 'var(--ember)' : 'currentColor'} strokeWidth={2.5}><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" /></svg>
          Scouts rate higher
        </button>
        <button
          type="button"
          onClick={() => {
            const next = !watchlistOnly;
            setWatchlistOnly(next);
            if (next) track('filter_used', { filter: 'watchlisted' });
          }}
          aria-pressed={watchlistOnly}
          className={chip(watchlistOnly)}
        >
          Watchlisted
        </button>
        <button type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)} className={chip(filtersOpen || activeRangeCount > 0)}>
          Filters{activeRangeCount > 0 ? ` (${activeRangeCount})` : ''}
        </button>
      </div>

      {filtersOpen && (
        <div className="next-card p-5 grid grid-cols-1 sm:grid-cols-2 gap-5">
          <RangeInput label="NEXT Score" range={scoreRange} onChange={setScoreRange} max={100} />
          <RangeInput label="Price ($)" range={priceRange} onChange={setPriceRange} />
        </div>
      )}

      {visible.length === 0 ? (
        <div className="next-card text-center py-16" style={{ color: 'var(--text-muted)' }}>
          {emptyMessage}
        </div>
      ) : (
        <>
        {/* Phones: compact rows. Wider screens: the cards. */}
        <ul className="md:hidden list-none p-0 -mx-2 m-0 flex flex-col" aria-label="Artists">
          {visible.map((row) => <li key={row.artist.id}><ArtistRow row={row} /></li>)}
        </ul>
        <div className="hidden md:grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {visible.map((row) => (
            <ArtistCard
              key={row.artist.id}
              row={row}
              hotSignal={row.artist.id === hotSignalId}
              watching={watchedSet.has(row.artist.id)}
              sinceWatched={sinceWatchedByArtist[row.artist.id]}
            />
          ))}
        </div>
        </>
      )}
    </div>
  );
}

function RangeInput({
  label, range, onChange, max,
}: {
  label: string;
  range: RangeFilter;
  onChange: (r: RangeFilter) => void;
  max?: number;
}) {
  return (
    <div>
      <div className="text-xs font-mono mb-1.5" style={{ color: 'var(--text-faint)' }}>{label}</div>
      <div className="flex items-center gap-2">
        <input
          type="number"
          min={0}
          max={max}
          value={range.min}
          onChange={(e) => onChange({ ...range, min: e.target.value })}
          placeholder="Min"
          className="w-full px-2.5 py-1.5 rounded-lg text-sm border"
          style={{ background: 'var(--surface-2)', borderColor: 'var(--border-soft)', color: 'var(--text)' }}
        />
        <span style={{ color: 'var(--text-faint)' }}>–</span>
        <input
          type="number"
          min={0}
          max={max}
          value={range.max}
          onChange={(e) => onChange({ ...range, max: e.target.value })}
          placeholder="Max"
          className="w-full px-2.5 py-1.5 rounded-lg text-sm border"
          style={{ background: 'var(--surface-2)', borderColor: 'var(--border-soft)', color: 'var(--text)' }}
        />
      </div>
    </div>
  );
}
