import { db } from './pg';
import { logAdminAction } from './audit';
import { LIQUIDITY, RETIRED, postLedgerEntry, reserveAccount, userAccount } from './market-ledger';
import { quoteSell } from './next-market';
import { recordMarketEvent } from './market-events';
import { pushToPlayer } from './push';

// Retiring an artist from NEXT: for artists who didn't sign up themselves (the ones the early YouTube scan listed).
// NEXT now lists only artists who joined and accepted the Artist Terms, so these come off — and nobody who backed
// them loses out:
//
//   - Every holder is paid exactly what their position is worth right now: what selling it alone would pay, the
//     value their portfolio shows. It arrives as a sale in their history ("Retired from NEXT"), with the profit or
//     loss counted like any sale, and a notification explains it.
//   - The artist's reserve pays for it. Paying everyone their stand-alone value can need a little more than the
//     reserve holds (on the curve, selling everything at once pays less than the positions add up to); NEXT covers
//     the gap from `liquidity`, the disclosed virtual source already used for approved depth increases. Anything
//     left in the reserve goes to `retired`. One balanced ledger entry; reconciliation keeps passing.
//   - The artist stays in the database (off NEXT via next_listed, trading stopped for good; its Scout stage is untouched), so Founding Believer cards,
//     trade history and the price chart survive. Nothing is deleted.
//
// Admins only; every retirement is in the audit log with the totals.

export type RetirementPreview = {
  artistId: number; name: string; holders: number; shares: number; payoutCents: number; reserveCents: number;
  topUpCents: number; leftoverCents: number; alreadyRetired: boolean;
};

type Holding = { id: number; user_id: number; shares: number; cost_basis_cents: number };
type ArtistRow = {
  id: number; name: string; next_current_price_cents: number | null; next_anchor_price_cents: number | null; next_depth_cents: number;
  next_reserve_cents: number; next_shares_outstanding: number; next_retired_shares: number; next_retired_at: string | null;
};

async function load(artistId: number, lock: boolean): Promise<{ artist: ArtistRow; holdings: Holding[] } | null> {
  const artist = (await db.prepare(`
    SELECT id, name, next_current_price_cents, next_anchor_price_cents, next_depth_cents, next_reserve_cents,
           next_shares_outstanding::float8 AS next_shares_outstanding, next_retired_shares::float8 AS next_retired_shares, next_retired_at
    FROM artists WHERE id = ? ${lock ? 'FOR UPDATE' : ''}`).get(artistId)) as ArtistRow | undefined;
  if (!artist) return null;
  const holdings = (await db.prepare(`SELECT id, user_id, shares::float8 AS shares, cost_basis_cents FROM next_holdings WHERE artist_id = ? AND shares > 0 ORDER BY id ${lock ? 'FOR UPDATE' : ''}`)
    .all(artistId)) as Holding[];
  return {
    artist: { ...artist, next_reserve_cents: Number(artist.next_reserve_cents), next_depth_cents: Number(artist.next_depth_cents) },
    holdings: holdings.map((h) => ({ ...h, id: Number(h.id), user_id: Number(h.user_id), shares: Number(h.shares), cost_basis_cents: Number(h.cost_basis_cents) })),
  };
}

function plan(artist: ArtistRow, holdings: Holding[]) {
  const price = Number(artist.next_current_price_cents ?? 0);
  const payouts = holdings.map((h) => ({ h, quote: quoteSell(price, h.shares, artist.next_depth_cents) }));
  const payoutCents = payouts.reduce((t, p) => t + p.quote.proceedsCents, 0);
  const reserveCents = artist.next_reserve_cents;
  return {
    payouts, payoutCents, reserveCents,
    topUpCents: Math.max(0, payoutCents - reserveCents),
    leftoverCents: Math.max(0, reserveCents - payoutCents),
  };
}

export async function previewRetirement(artistId: number): Promise<RetirementPreview | null> {
  const l = await load(artistId, false);
  if (!l) return null;
  const p = plan(l.artist, l.holdings);
  return {
    artistId, name: l.artist.name, holders: new Set(l.holdings.map((h) => h.user_id)).size,
    shares: l.holdings.reduce((t, h) => t + h.shares, 0), payoutCents: p.payoutCents, reserveCents: p.reserveCents,
    topUpCents: p.topUpCents, leftoverCents: p.leftoverCents, alreadyRetired: !!l.artist.next_retired_at,
  };
}

// The artists that would come off NEXT: every artist with a NEXT price who didn't join through the Artist sign-up or
// claim their page, and isn't retired yet. Artists only in the Scout tool (no NEXT price) aren't touched.
export async function getRetirementCandidates(): Promise<RetirementPreview[]> {
  const rows = (await db.prepare(`
    SELECT id FROM artists
    WHERE next_retired_at IS NULL AND next_current_price_cents IS NOT NULL AND COALESCE(score_source, '') <> 'artist_signup' AND claimed_by_user_id IS NULL
    ORDER BY name`).all()) as { id: number }[];
  const out: RetirementPreview[] = [];
  for (const r of rows) { const p = await previewRetirement(Number(r.id)); if (p) out.push(p); }
  return out;
}

export type RetireResult = { ok: true; preview: RetirementPreview; paid?: { userId: number; cents: number }[] } | { ok: false; error: string; status: number };

export async function retireArtist(admin: { id: number; role: string }, artistId: number, reason: string): Promise<RetireResult> {
  if (admin.role !== 'admin') return { ok: false, error: 'forbidden', status: 403 };
  const why = reason.trim().slice(0, 300);
  if (!why) return { ok: false, error: 'Say why (it’s kept in the audit log).', status: 400 };
  return await db.transaction(async (): Promise<RetireResult> => {
    const l = await load(artistId, true);
    if (!l) return { ok: false, error: 'Artist not found.', status: 404 };
    if (l.artist.next_retired_at) return { ok: false, error: 'Already retired.', status: 409 };
    const { artist, holdings } = l;
    const p = plan(artist, holdings);
    const now = new Date().toISOString();
    const price = Number(artist.next_current_price_cents ?? 0);

    for (const { h, quote } of p.payouts) {
      const realized = quote.proceedsCents - h.cost_basis_cents;
      await db.prepare('UPDATE users SET next_credits_cents = next_credits_cents + ? WHERE id = ?').run(quote.proceedsCents, h.user_id);
      const tx = await db.prepare(`
        INSERT INTO next_transactions (user_id, artist_id, created_at, type, shares, price_cents_per_share, credits_delta_cents, realized_pnl_cents)
        VALUES (?, ?, ?, 'sell', ?, ?, ?, ?)`).run(h.user_id, artistId, now, String(h.shares), Math.round(quote.executionCents), quote.proceedsCents, realized);
      await recordMarketEvent({ artistId, kind: 'trade', createdAt: now, side: 'sell', creditsCents: quote.proceedsCents, feeCents: 0, shares: String(h.shares),
        fillPriceCents: quote.executionCents, priceAfterCents: price, depthCents: artist.next_depth_cents, transactionId: Number(tx.lastInsertRowid) });
      await db.prepare('DELETE FROM next_holdings WHERE id = ?').run(h.id);
    }

    // One balanced entry: reserve and the NEXT top-up in, holders paid, the rest retired.
    await postLedgerEntry('artist_retired', [
      { account: reserveAccount(artistId), amountCents: -p.reserveCents, artistId },
      { account: LIQUIDITY, amountCents: -p.topUpCents, artistId },
      ...p.payouts.map(({ h, quote }) => ({ account: userAccount(h.user_id), amountCents: quote.proceedsCents, userId: h.user_id, artistId })),
      { account: RETIRED, amountCents: p.leftoverCents, artistId },
    ], { createdAt: now, memo: `Retired from NEXT: ${why}` });

    // Empty curve at its anchor: no shares, no reserve, nothing owed. Hidden, trading stopped for good.
    const anchor = Number(artist.next_anchor_price_cents ?? artist.next_current_price_cents ?? 0) || null;
    await db.prepare(`
      UPDATE artists SET next_shares_outstanding = 0, next_retired_shares = 0, next_reserve_cents = 0, next_current_price_cents = ?,
        next_retired_at = ?, next_trading_halted_at = COALESCE(next_trading_halted_at, ?), next_trading_halt_reason = ?, next_listed = FALSE, updated_at = ?
      WHERE id = ?`).run(artist.next_current_price_cents == null ? null : anchor, now, now, 'Retired from NEXT: every holder was paid out.', now, artistId);
    if (anchor != null && artist.next_current_price_cents != null) {
      await db.prepare('INSERT INTO next_price_history (artist_id, recorded_at, price_cents) VALUES (?, ?, ?)').run(artistId, now, anchor);
    }
    await db.prepare('DELETE FROM next_watchlist WHERE artist_id = ?').run(artistId);
    await recordMarketEvent({ artistId, kind: 'halt', createdAt: now });
    await db.prepare("INSERT INTO contact_log (artist_id, created_at, type, message, author) VALUES (?, ?, 'note', ?, 'System')")
      .run(artistId, now, `Retired from NEXT (${why}). ${holdings.length} holder(s) paid ${(p.payoutCents / 100).toFixed(2)} Credits.`);

    const preview: RetirementPreview = {
      artistId, name: artist.name, holders: new Set(holdings.map((h) => h.user_id)).size, shares: holdings.reduce((t, h) => t + h.shares, 0),
      payoutCents: p.payoutCents, reserveCents: p.reserveCents, topUpCents: p.topUpCents, leftoverCents: p.leftoverCents, alreadyRetired: true,
    };
    await logAdminAction(admin.id, 'artist_retired', { type: 'artist', id: artistId },
      `${why} · ${preview.holders} holders paid ${p.payoutCents}¢ · reserve ${p.reserveCents}¢ · NEXT top-up ${p.topUpCents}¢ · retired ${p.leftoverCents}¢`);
    return { ok: true, preview, paid: p.payouts.map(({ h, quote }) => ({ userId: h.user_id, cents: quote.proceedsCents })) };
  }).then((r) => {
    // After the transaction commits: tell each holder's phone (in-app notifications read the ledger).
    if (r.ok) for (const { userId, cents } of r.paid ?? []) {
      pushToPlayer(userId, 'account', { title: `${r.preview.name} has left NEXT`, body: `Your shares were bought back at full value: ${(cents / 100).toFixed(2)} Credits are back in your balance.`, url: '/next/portfolio' });
    }
    return r;
  });
}

// For a player's notifications: the artists retired while they held them, and what they were paid.
export async function getRetirementPayoutsFor(userId: number): Promise<{ artist_id: number; artist_name: string; amount_cents: number; created_at: string }[]> {
  const rows = (await db.prepare(`
    SELECT l.artist_id, a.name AS artist_name, l.amount_cents, l.created_at FROM next_ledger l JOIN artists a ON a.id = l.artist_id
    WHERE l.kind = 'artist_retired' AND l.account = ? ORDER BY l.created_at DESC LIMIT 20`).all(userAccount(userId))) as { artist_id: number; artist_name: string; amount_cents: number; created_at: string }[];
  return rows.map((r) => ({ ...r, artist_id: Number(r.artist_id), amount_cents: Number(r.amount_cents) }));
}
