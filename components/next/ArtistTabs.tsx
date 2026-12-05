'use client';
import { createContext, useContext, useState } from 'react';

// The artist page on a phone: instead of one 12-screen column, the detail sits behind four tabs under the price
// chart (Overview · Score · Trades · More), like a stock app. From lg up the tabs disappear and every panel renders
// in place (`lg:contents`), so the desktop page is exactly what it was.
//
// On a phone the page's grid and left column are `display: contents` (see the artist page), which makes every card a
// direct child of the page's flex column — so `order` can put the tab bar right under the chart and the panels
// right under the tabs, wherever they sit in the markup.
export const ARTIST_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'posts', label: 'Posts' },          // only on a verified Artist's page (their profile and stock in one)
  { id: 'score', label: 'Score' },
  { id: 'trades', label: 'Trades' },
  { id: 'more', label: 'More' },
] as const;
export type ArtistTabId = (typeof ARTIST_TABS)[number]['id'];

const TabContext = createContext<{ active: ArtistTabId; setActive: (t: ArtistTabId) => void }>({ active: 'overview', setActive: () => {} });

export function ArtistTabsProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<ArtistTabId>('overview');
  return <TabContext.Provider value={{ active, setActive }}>{children}</TabContext.Provider>;
}

export function ArtistTabList({ withPosts = false }: { withPosts?: boolean }) {
  const { active, setActive } = useContext(TabContext);
  const tabs = ARTIST_TABS.filter((t) => withPosts || t.id !== 'posts');
  function onKeyDown(e: React.KeyboardEvent) {
    const i = tabs.findIndex((t) => t.id === active);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (next == null) return;
    e.preventDefault();
    const t = tabs[(next + tabs.length) % tabs.length];
    setActive(t.id);
    document.getElementById(`artist-tab-${t.id}`)?.focus();
  }
  return (
    <div
      role="tablist"
      aria-label="Artist sections"
      data-testid="artist-tabs"
      onKeyDown={onKeyDown}
      className="lg:hidden order-2 flex gap-6 -mx-5 px-5 sm:mx-0 sm:px-0 overflow-x-auto"
      style={{ borderBottom: '1px solid var(--border-soft)' }}
    >
      {tabs.map((t) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            id={`artist-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`artist-panel-${t.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => setActive(t.id)}
            className="shrink-0 pb-2.5 pt-1 text-[15px] min-h-[44px]"
            style={{
              color: selected ? 'var(--text)' : 'var(--text-muted)',
              fontWeight: selected ? 600 : 400,
              borderBottom: `2px solid ${selected ? 'var(--ember)' : 'transparent'}`,
              marginBottom: -1,
            }}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

// One piece of a tab's content. A tab can have several pieces (they keep their markup order); only the first
// carries the tabpanel role and id that the tab button points at.
export function ArtistTabPanel({ tab, first = false, children }: { tab: ArtistTabId; first?: boolean; children: React.ReactNode }) {
  const { active } = useContext(TabContext);
  return (
    <div
      {...(first ? { id: `artist-panel-${tab}`, role: 'tabpanel', 'aria-labelledby': `artist-tab-${tab}` } : {})}
      data-artist-tab={tab}
      className={`${active === tab ? 'flex' : 'hidden'} flex-col gap-5 order-3 lg:contents`}
    >
      {children}
    </div>
  );
}
