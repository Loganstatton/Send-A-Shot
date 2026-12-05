'use client';
import { useEffect, useRef, useState } from 'react';

// The tab bar under a profile header (Posts, Takes, Founding, Stats…). Every panel stays in the page (hidden when not
// selected), so links like /next/profile/7#founding-12 still land: the tab holding that anchor opens and scrolls to it.
export type ProfileTab = { id: string; label: string; count?: number; content: React.ReactNode };

export default function ProfileTabs({ tabs, initial }: { tabs: ProfileTab[]; initial?: string }) {
  const [active, setActive] = useState(initial && tabs.some((t) => t.id === initial) ? initial : tabs[0]?.id);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    const fromQuery = new URLSearchParams(window.location.search).get('tab');
    if (fromQuery && tabs.some((t) => t.id === fromQuery)) { setActive(fromQuery); return; }
    if (!hash) return;
    const target = document.getElementById(hash);
    const panel = target?.closest('[data-profile-panel]') as HTMLElement | null;
    if (panel?.dataset.profilePanel) {
      setActive(panel.dataset.profilePanel);
      window.setTimeout(() => target?.scrollIntoView({ block: 'center' }), 50);
    }
  }, [tabs]);
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = tabs.findIndex((t) => t.id === active);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    setActive(next.id);
    listRef.current?.querySelector<HTMLButtonElement>(`#tab-${next.id}`)?.focus();
  }
  return (
    <div className="flex flex-col">
      <div ref={listRef} role="tablist" aria-label="Profile" onKeyDown={onKeyDown}
        className="sticky top-0 z-10 flex border-b -mx-5 sm:mx-0 px-2 sm:px-0 overflow-x-auto"
        style={{ borderColor: 'var(--border-soft)', background: 'var(--bg)' }}>
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <button key={t.id} id={`tab-${t.id}`} type="button" role="tab" aria-selected={on} aria-controls={`panel-${t.id}`} tabIndex={on ? 0 : -1}
              onClick={() => setActive(t.id)} data-testid={`profile-tab-${t.id}`}
              className="flex-1 min-w-[78px] px-3 py-3 text-[13.5px] font-semibold whitespace-nowrap -mb-px"
              style={{ color: on ? 'var(--text)' : 'var(--text-faint)', borderBottom: `2px solid ${on ? 'var(--ember)' : 'transparent'}` }}>
              {t.label}{t.count != null && t.count > 0 && <span className="num ml-1.5 text-[12px]" style={{ color: 'var(--text-faint)' }}>{t.count}</span>}
            </button>
          );
        })}
      </div>
      {tabs.map((t) => (
        <div key={t.id} id={`panel-${t.id}`} role="tabpanel" aria-labelledby={`tab-${t.id}`} hidden={t.id !== active} data-profile-panel={t.id} className="pt-5">
          {t.content}
        </div>
      ))}
    </div>
  );
}
