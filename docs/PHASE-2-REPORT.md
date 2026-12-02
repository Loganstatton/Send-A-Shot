# Phase 2: live market updates — implementation report

Status: **live on production since 14:35 UTC, 2 Dec 2026** (merge commit 02b6743, PR #103), after your approval
the same day. See §4a.

Your decisions (2 Dec 2026) are applied as follows:

| Decision | What was built |
|---|---|
| Stay on the free hosting | Pages **refresh by themselves every 7 s** (every 30 s in a hidden tab) instead of streaming. No added cost. |
| Lightweight Charts with attribution | Candlestick and volume charts using TradingView Lightweight Charts 5.2.1 (Apache-2.0). The TradingView logo link is shown on every chart, and the notice is recorded in `THIRD_PARTY_NOTICES.md`. |
| Candles 1m / 5m / 1h / 1d | Four interval buttons covering the last 24 hours, last 7 days, last 90 days and all time. |
| Anonymous trade tape | "A player bought $500.00 at $10.01". No player is named, and the table it reads from doesn't store who traded. |

## 1. What players see

- **Automatic updates.** An artist page updates on its own: price, buy/sell quotes, the trade list, the chart,
  and the player's own balance and holdings in the trade panel. Discover, the leaderboard and the portfolio
  update the same way.
- **A status dot,** showing one of:
  - "Updated just now / Ns ago";
  - "Reconnecting…" if the site can't be reached;
  - "Paused for a market check" when an artist is paused.
- **Candlesticks** built only from trades, with volume bars. A period with no trades has no candle. An artist
  with no trades yet keeps its simple price line.
- **"Trades",** the anonymous list of every trade, replacing the old "Recent activity" list on artist pages,
  which named players.
- **Price moves while confirming.** If the price changes while a player is on the confirm screen, they're
  sent back to review with "The price just changed…", so nobody confirms numbers that are out of date. The
  server's 2% price guard from Phase 1 still applies.

## 2. How it works

- **Event log.** Migration 017 adds `next_market_events`: one row per trade, listing, depth change, pause or
  resume. Each row is written in the same database transaction as the change, while that artist's row is
  locked.
  - A refused or rolled-back trade leaves no row.
  - For each artist, the sequence order is the commit order.
  - Existing trades are backfilled.
  - Restoring any backup re-runs the backfill. It is safe to repeat.
- **Pulse.** Open pages poll `GET /api/next/market/pulse`, a fingerprint of the event log (the row count and
  latest sequence number, plus the artist's paused state). Only when it changes does the page re-render, from
  the same database queries as a normal page load. Nothing on screen is guessed or updated ahead of the server.
- **Candles.** `GET /api/next/artists/{id}/candles?interval=` builds them from the price history and the
  logged trades (`lib/candles.ts`):
  - open is the price just before the first trade in the period;
  - close is the price after the last;
  - high and low include the open;
  - volume is Credits traded.
- **Reconciliation** now also checks that every trade is in the event log.

## 3. Tests

| Suite | Result |
|---|---|
| Unit and integration (vitest, real Postgres) | **580 / 580 pass** (one test of a removed, name-showing query was deleted; the feed query's test now checks that no player data comes back). New: `candles.test.ts` and `market-events.test.ts` (11 tests). `market-migration.test.ts` now runs 001→015→016→017 on pre-Phase-1 data: nothing changes, every trade is logged once, and the backfill is safe to repeat. |
| New browser suite `live-market` | **23 / 23**. A second player's trade appears on the watcher's page with no reload: tape, price, candles and the TradingView link. The tape never names the trader. An open confirm screen reacts to a price move. A pause shows, and resume clears it. The watcher's own portfolio value updates. Discover updates. The market-wide activity feed says "A player" and never names the other player. Public endpoints carry no player data. Bad intervals are refused. The books balance. |
| All other browser suites | **All pass**: main 55/55, guest 24/24, leagues 23/23, onboarding 20/20, challenges 18/18, discovery 14/14, artist-requests 12/12, analytics 6/6, security 14/14, social 9/9, keyboard 3/3, dead-ends sweep (no dead ends), trade-exploit 15/15, market-maker 28/28. |
| Load check (`scripts/pulse-load-check.mjs`) | 1,000 simulated open pages polling every 7 s on this machine: ~142 requests/s, 0 errors, response time 4 ms median, 19 ms for 95% of requests, 44 ms for 99%. Render's free instance has far less CPU, so it would hold fewer; that only matters well beyond the beta's size. |

## 4. Staging

Staging (`send-a-shot-staging.onrender.com`, its own database schema) deployed the Phase 2 branch, and
migration 017 ran on the first request. Checked on 2 Dec 2026:

- **Backfill.** The pulse showed 5 events, one for each of staging's 5 existing trades.
- **Phase 1 trade check** (`scripts/staging-trade-check.mjs`): **28 / 28 pass.** The labelled staging test
  account bought 100 Credits and sold them again. The fee, shares, reserve, ledger and balances were exact, and
  the books balanced before and after.
- **Events from the new trades.** Both trades appeared in the event log (pulse went from 5 to 7). The 1-minute
  candle endpoint returned one candle with 2 trades and 199.49 Credits of volume. An unknown interval returned
  400.
- **Reconciliation** after the trades: **ok, no issues**. That includes the new check that every trade is in
  the event log.
- **Artist page, logged out.** In a real browser:
  - the status read "Updated just now";
  - the candlestick chart drew, with the TradingView link;
  - the "Trades" list showed "A player bought $100.00 at $28.85" / "A player sold $99.49 at $28.84" without
    naming anyone;
  - there were no page errors.

Production was not touched.

## 4a. Production rollout (2 Dec 2026)

1. **Backup first.** A fresh production snapshot and its encrypted off-site copy were taken by the daily backup
   workflow, run on demand at 14:31 UTC. The workflow's reconciliation also passed.
2. **Snapshot of the public pages** (`scripts/prod-public-snapshot.mjs`) recorded every price, leaderboard
   amount and public holding: 49 artists.
3. **Merge.** PR #103 merged to `main`, and Render deployed it. The pulse endpoint answered at 14:35 UTC.
4. **Migration 017.** It ran on the first request. The event log holds exactly the 8 existing production
   trades.
5. **Production reconciliation** (market audit workflow): **ok, no issues, no artists paused.** The migration
   check was ok, and 8 trades were checked, covering 49 artists, 1 account and 3 ledger entries.
6. **Public pages compared before and after.** **Identical**: every price, leaderboard amount and public
   holding is unchanged.
7. **In a real browser, logged out:**
   - Artists #23 and #48 (the two with trades) show "Updated just now", the candlestick chart with the
     TradingView link, and the anonymous "Trades" list.
   - An artist with no trades keeps its price line and says "No trades yet".
   - Discover and the leaderboard show the live status.
   - There were no page errors.

As you instructed, no production test account was made and no test trade was placed. The Market Activity page
needs a signed-in account, so it was checked in the browser tests and on staging, not on production. Trading
was never paused for this deploy, because Phase 2 doesn't change the trading engine.

## 5. Known limitations and notes

- **The free instance still sleeps** after 15 minutes without visitors. The first visitor after a quiet spell
  waits for it to wake. Once a page is open, it updates every few seconds.
- **The pulse counts the event log on each poll.** That is fine for the beta. A stored counter will be needed
  once there are hundreds of thousands of trades.
- **Market-wide activity feed.** You decided on 2 Dec 2026 that this should be anonymous too. The Market
  Activity page's feed (`MarketActivityFeed`) now says "A player", and its query (`getRecentMarketTrades`) no
  longer reads player names at all. The unused per-artist query that named players was removed.
- **Unchanged:** the trading engine, fees and limits (Phase 1), SCOUT, and the ad projects.

## 6. Rollback

- Migration 017 only adds a table, so the Phase 1 code runs unchanged without it.
- Rolling back the code leaves the table in place, which is harmless.
- No balance, holding or price is touched.
