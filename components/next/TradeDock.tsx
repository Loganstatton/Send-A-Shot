'use client';
import { useEffect, useState } from 'react';
import { formatCents } from '@/lib/format';

export const TRADE_MODE_EVENT = 'next:trade-mode';

// Where the one TradePanel lives. From lg up it's the page's right column (sticky, as before). On a phone it's a
// bottom sheet: a fixed Sell / Buy bar sits at the bottom of the screen, and tapping either slides the same
// TradePanel up in the chosen mode (TradePanel listens for TRADE_MODE_EVENT). One panel, one set of ids, one source
// of truth for what a trade does — the sheet is only where it's shown.
export default function TradeDock({
  artistName, priceCents, canBuy, canSell, children,
}: { artistName: string; priceCents: number; canBuy: boolean; canSell: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    // Behind the sheet the page shouldn't scroll; only on phones, where the sheet is fixed.
    const phone = window.matchMedia('(max-width: 1023px)').matches;
    const prev = document.body.style.overflow;
    if (phone) document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open]);

  function openIn(mode: 'buy' | 'sell') {
    window.dispatchEvent(new CustomEvent(TRADE_MODE_EVENT, { detail: mode }));
    setOpen(true);
    // move focus into the sheet (its close button — not the amount field, which would pop the keyboard over it)
    requestAnimationFrame(() => document.getElementById('trade-dock-close')?.focus({ preventScroll: true }));
  }

  return (
    <>
      {open && (
        <div
          aria-hidden="true"
          className="lg:hidden fixed inset-0 z-50"
          style={{ background: 'oklch(8% 0.01 40 / 0.6)' }}
          onClick={() => setOpen(false)}
        />
      )}
      <div
        data-testid="trade-dock"
        {...(open ? { role: 'dialog', 'aria-modal': true, 'aria-label': `Trade ${artistName}` } : {})}
        className={
          open
            ? 'trade-dock-open fixed inset-x-0 bottom-0 z-[60] max-h-[88dvh] overflow-y-auto rounded-t-3xl lg:static lg:z-auto lg:max-h-none lg:overflow-visible lg:rounded-none lg:sticky lg:top-6 lg:self-start'
            : 'hidden lg:block lg:sticky lg:top-6 lg:self-start'
        }
        style={open ? { background: 'var(--surface)', borderTop: '1px solid var(--border)', paddingBottom: 'env(safe-area-inset-bottom)' } : undefined}
      >
        {open && (
          <div className="lg:hidden flex items-center justify-between px-4 pt-2">
            <span aria-hidden="true" className="w-10" />
            <span aria-hidden="true" className="w-10 h-[5px] rounded-full" style={{ background: 'var(--border)' }} />
            <button
              type="button"
              id="trade-dock-close"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="w-10 h-10 flex items-center justify-center rounded-full"
              style={{ color: 'var(--text-muted)' }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>
        )}
        {children}
      </div>

      {!open && (canBuy || canSell) && (
        <div
          data-testid="mobile-trade-bar"
          className="lg:hidden fixed left-0 right-0 bottom-0 z-40 flex gap-2.5 px-4 pt-3"
          style={{ background: 'oklch(12% 0.012 40 / 0.96)', backdropFilter: 'blur(12px)', borderTop: '1px solid var(--border-soft)', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        >
          {canSell && (
            <button
              type="button"
              onClick={() => openIn('sell')}
              className="flex-1 h-[52px] rounded-[14px] text-[16px] font-semibold border"
              style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              Sell
            </button>
          )}
          {canBuy && (
            <button
              type="button"
              onClick={() => openIn('buy')}
              className="flex-[2] h-[52px] rounded-[14px] text-[16px] font-bold"
              style={{ background: 'var(--ember)', color: 'var(--on-ember)' }}
            >
              Buy · <span className="num">{formatCents(priceCents)}</span>
            </button>
          )}
        </div>
      )}
    </>
  );
}
