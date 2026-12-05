import { NextResponse } from 'next/server';
import { executeTradeRequest, getFeedEvent, logEvent } from '@/lib/db';
import { getFoundingCard } from '@/lib/founding-card';
import { viaArtistFromCookieHeader } from '@/lib/artist-promo';
import { getSessionUser } from '@/lib/auth';
import { NextTransactionType } from '@/lib/types';

export const dynamic = 'force-dynamic';

// Far above anything a real account can hold, and above the "sell
// everything" sentinel (see SELL_ALL_SENTINEL_CENTS) — just a bound so an
// absurd number never reaches the trade math.
const MAX_TRADE_AMOUNT_CENTS = 1_000_000_000_000;

function respond(status: number, body: unknown) {
  return NextResponse.json(body, { status });
}

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  // Maintenance switch (Render env var NEXT_TRADING_PAUSED=1): stops new trades only. Browsing,
  // portfolios, discovery and everything else keep working; nothing is changed or lost.
  if (process.env.NEXT_TRADING_PAUSED === '1') {
    return respond(503, { error: 'Trading is paused for a short maintenance update. Your Credits and holdings are safe.' });
  }
  // Any logged-in user can paper-trade — public, internal, and admin alike.
  const user = await getSessionUser();
  if (!user) return respond(401, { error: 'unauthorized' });

  const artistId = Number(params.id);
  if (!Number.isInteger(artistId)) return respond(400, { error: 'invalid id' });

  const body = (await req.json().catch(() => null)) as {
    type?: NextTransactionType; credits_amount_cents?: number; idempotencyKey?: string;
    referralSource?: string; referralFeedEventId?: number;
    // The price the player was shown; the trade is refused if the market has since moved >2% against them.
    quotedPriceCents?: number;
  } | null;
  if (!body || typeof body !== 'object') return respond(400, { error: 'invalid request body' });
  if (body.type !== 'buy' && body.type !== 'sell') {
    return respond(400, { error: "type must be 'buy' or 'sell'" });
  }
  if (
    typeof body.credits_amount_cents !== 'number' || !Number.isFinite(body.credits_amount_cents) ||
    body.credits_amount_cents <= 0 || body.credits_amount_cents > MAX_TRADE_AMOUNT_CENTS
  ) {
    return respond(400, { error: 'credits_amount_cents must be a positive number' });
  }

  // Duplicate check, rate limit, the trade itself and remembering its
  // response all happen inside executeTradeRequest as one atomic step — see
  // its own comment for why they can't be separate calls from here. A
  // retried/duplicated request carrying the same client-generated key gets
  // back the ORIGINAL response (`replayed`) instead of trading twice.
  const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey ? body.idempotencyKey.slice(0, 100) : undefined;
  const quotedPriceCents = typeof body.quotedPriceCents === 'number' && Number.isFinite(body.quotedPriceCents) && body.quotedPriceCents > 0
    ? body.quotedPriceCents : undefined;
  const outcome = await executeTradeRequest(user.id, artistId, body.type, body.credits_amount_cents, idempotencyKey, { quotedPriceCents });
  const { status, body: responseBody, result } = outcome;
  if (outcome.replayed || !result) return respond(status, await withFoundingCard(user, artistId, responseBody));

  if (!result.ok) return respond(status, responseBody);
  await logEvent(user.id, body.type === 'buy' ? 'buy_completed' : 'sell_completed', { artistId, creditsAmountCents: body.credits_amount_cents });

  // Feed referral attribution — additive only, never affects the trade
  // above (already fully executed and validated by this point). Only
  // logged for a genuinely executed trade, never an idempotent replay (a
  // replay returned above, before reaching here).
  // Re-checks the feed_events row actually exists so a tampered/garbage id
  // can't poison analytics with a fake reference.
  if (body.referralSource === 'feed' && Number.isInteger(body.referralFeedEventId) && (await getFeedEvent(body.referralFeedEventId!))) {
    await logEvent(user.id, 'feed_trade_completed', {
      artistId, feedEventId: body.referralFeedEventId, tradeType: body.type, creditsAmountCents: body.credits_amount_cents,
    });
  }

  // A first buy by someone who arrived through this artist's own share link counts for the link (lib/artist-promo.ts).
  if (result.ok && result.foundingBeliever && viaArtistFromCookieHeader(req.headers.get('cookie')) === artistId) {
    await logEvent(user.id, 'artist_link_backer', { artistId });
  }
  return respond(status, await withFoundingCard(user, artistId, responseBody));
}

// A buy that was the player's first-ever buy of the artist made their Founding Believer record, and says so
// (foundingBeliever: true): swap in the card so the trade panel can play the reveal. A resent request gets the same
// answer, card included, since its first response may never have arrived; a later buy never carries the flag.
async function withFoundingCard(user: { id: number; name: string }, artistId: number, body: unknown): Promise<unknown> {
  if (!body || typeof body !== 'object' || (body as { foundingBeliever?: unknown }).foundingBeliever !== true) return body;
  const card = await getFoundingCard(user.id, user.name, artistId);
  return { ...(body as object), foundingBeliever: card ?? undefined };
}

