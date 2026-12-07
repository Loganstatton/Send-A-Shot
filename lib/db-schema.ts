// Postgres schema for Scout + NEXT, as ordered, versioned migrations.
//
// Migration 001 is the full schema as of the SQLite -> Postgres move: every
// table lib/db.ts used to create with better-sqlite3, with every later
// addColumnIfMissing() column folded in. To change the schema from here on,
// APPEND a new migration (never edit one that has shipped) — lib/pg.ts
// applies whatever is missing, once, in order, under an advisory lock, and
// records it in schema_migrations.
//
// Type choices, and why:
//   * BIGSERIAL/BIGINT everywhere SQLite had INTEGER. SQLite integers are
//     64-bit; a 32-bit Postgres INTEGER would overflow on things SQLite
//     stored fine (a big channel's view count, a large credits balance).
//     lib/pg.ts parses BIGINT back into a JS number.
//   * DOUBLE PRECISION where SQLite had REAL.
//   * TEXT COLLATE "C" for every text column. Timestamps are ISO-8601
//     strings compared with <, >= and ORDER BY in SQL and again with plain
//     string comparison in JS; "C" (byte order) is the only collation where
//     those two always agree, and it is what SQLite did.
//   * 0/1 flags stay integers (not BOOLEAN) — the app reads and writes them
//     as 0/1 throughout.
export type Migration = { id: string; sql: string };

// Established stars listed on NEXT before the beta (production roster, 2 Dec 2026). NEXT is about finding artists
// early, so the owner had them hidden before inviting testers (migration 018). Matched by exact name, so any
// other database (staging, tests, a fresh install) is untouched.
export const ESTABLISHED_ARTISTS_HIDDEN_BEFORE_BETA = [
  'Drake',
  'The Weeknd',
  'Beyoncé',
  'Bad Bunny',
  'Ariana Grande',
  'Ed Sheeran',
  'Rihanna',
  'Justin Bieber',
  'Kanye West',
  'Billie Eilish',
  'Post Malone',
  'Doja Cat',
  'SZA',
  'Travis Scott',
  'Olivia Rodrigo',
  'Dua Lipa',
  'Harry Styles',
  'BTS',
  'Bruno Mars',
  'Kendrick Lamar',
  'Adele',
  'Coldplay',
  'Imagine Dragons',
  'Eminem',
  'Lady Gaga',
  'Katy Perry',
  'Shakira',
  'J Balvin',
  'Karol G',
  'Peso Pluma',
  'Morgan Wallen',
  'Luke Combs',
  'Zach Bryan',
  'Nicki Minaj',
  'Cardi B',
  '21 Savage',
  'Future',
  'Lil Baby',
  'Chris Brown',
  'Usher',
  'Sabrina Carpenter',
  'Chappell Roan',
  'Tyler, The Creator',
  'Frank Ocean',
];
const sqlString = (v: string) => `'${v.replace(/'/g, "''")}'`;

// Logs every trade that isn't in the market event log yet (Phase 2). Safe to run any number of times. Run by
// migration 017 and after every backup restore (a snapshot from before 017 has no event log).
export const MARKET_EVENTS_BACKFILL_SQL = `
INSERT INTO next_market_events (created_at, artist_id, kind, side, credits_cents, fee_cents, shares, fill_price_cents, transaction_id)
  SELECT t.created_at, t.artist_id, 'trade', t.type, ABS(t.credits_delta_cents), t.fee_cents, t.shares, t.price_cents_per_share, t.id
  FROM next_transactions t
  WHERE NOT EXISTS (SELECT 1 FROM next_market_events e WHERE e.transaction_id = t.id)
  ORDER BY t.created_at, t.id;
`;

// Sets up market-maker accounting from whatever balances and holdings exist, without changing any of them.
// Run by migration 016, and again after restoring a snapshot taken before 016 (lib/db-backup.ts).
//  • every artist listed so far keeps its Score-based listing rule (only new artists list at 10 Credits)
//  • Q = all shares players hold; the anchor puts the curve through today's price at Q
//  • the reserve is funded with exactly what all holders could get, rounded up (an 'opening_reserve' entry)
//  • every player's current balance is entered as an 'opening_balance' from 'issuance'
//  • a snapshot of balances, holdings, prices and counts is kept for verification
export const MARKET_ACCOUNTING_INIT_SQL = `
UPDATE artists SET next_listing_rule = 'score';
UPDATE artists a SET next_shares_outstanding = COALESCE((SELECT SUM(h.shares) FROM next_holdings h WHERE h.artist_id = a.id), 0),
                     next_retired_shares = 0;
UPDATE artists SET next_anchor_price_cents = next_current_price_cents / (1 + next_current_price_cents * next_shares_outstanding / next_depth_cents)
  WHERE next_current_price_cents IS NOT NULL;
UPDATE artists SET next_reserve_cents = CEIL(next_depth_cents * LN(next_current_price_cents / next_anchor_price_cents))
  WHERE next_current_price_cents IS NOT NULL;
UPDATE artists SET next_reserve_cents = 0 WHERE next_current_price_cents IS NULL;

DELETE FROM next_ledger WHERE kind IN ('opening_balance', 'opening_reserve');
INSERT INTO next_ledger (entry_id, created_at, account, amount_cents, kind, user_id)
  SELECT 'open-user-' || id, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'user:' || id, next_credits_cents, 'opening_balance', id FROM users;
INSERT INTO next_ledger (entry_id, created_at, account, amount_cents, kind, user_id)
  SELECT 'open-user-' || id, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'issuance', -next_credits_cents, 'opening_balance', id FROM users;
INSERT INTO next_ledger (entry_id, created_at, account, amount_cents, kind, artist_id)
  SELECT 'open-reserve-' || id, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'reserve:' || id, next_reserve_cents, 'opening_reserve', id FROM artists WHERE next_reserve_cents <> 0;
INSERT INTO next_ledger (entry_id, created_at, account, amount_cents, kind, artist_id)
  SELECT 'open-reserve-' || id, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'opening_reserve', -next_reserve_cents, 'opening_reserve', id FROM artists WHERE next_reserve_cents <> 0;

DELETE FROM next_market_migration_snapshot;
INSERT INTO next_market_migration_snapshot (recorded_at, kind, user_id, credits_cents)
  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'balance', id, next_credits_cents FROM users;
INSERT INTO next_market_migration_snapshot (recorded_at, kind, user_id, artist_id, shares, price_cents, cost_basis_cents)
  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'holding', h.user_id, h.artist_id, h.shares, a.next_current_price_cents, h.cost_basis_cents
  FROM next_holdings h JOIN artists a ON a.id = h.artist_id;
INSERT INTO next_market_migration_snapshot (recorded_at, kind, artist_id, price_cents)
  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'artist', id, next_current_price_cents FROM artists;
INSERT INTO next_market_migration_snapshot (recorded_at, kind, count_value)
  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'count_transactions', COUNT(*) FROM next_transactions;
INSERT INTO next_market_migration_snapshot (recorded_at, kind, count_value)
  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'count_price_history', COUNT(*) FROM next_price_history;
`;


export const MIGRATIONS: Migration[] = [
  {
    id: '001_initial_schema',
    sql: `
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  created_at TEXT COLLATE "C" NOT NULL,
  name TEXT COLLATE "C" NOT NULL,
  email TEXT COLLATE "C" NOT NULL UNIQUE,
  password_hash TEXT COLLATE "C" NOT NULL,
  role TEXT COLLATE "C" NOT NULL DEFAULT 'public',
  next_credits_cents BIGINT NOT NULL DEFAULT 1000000,
  next_onboarded_at TEXT COLLATE "C",
  avatar_url TEXT COLLATE "C",
  email_verified_at TEXT COLLATE "C",
  tos_accepted_at TEXT COLLATE "C",
  privacy_accepted_at TEXT COLLATE "C",
  show_positions_publicly BIGINT NOT NULL DEFAULT 0,
  notify_watchlist_moves BIGINT NOT NULL DEFAULT 1,
  notify_new_artists BIGINT NOT NULL DEFAULT 1,
  notify_founding_believer BIGINT NOT NULL DEFAULT 1,
  notify_portfolio_milestones BIGINT NOT NULL DEFAULT 1,
  notify_leaderboard_rank BIGINT NOT NULL DEFAULT 1,
  email_notifications_enabled BIGINT NOT NULL DEFAULT 0,
  notifications_emailed_through TEXT COLLATE "C",
  last_login_at TEXT COLLATE "C"
);

CREATE TABLE IF NOT EXISTS artists (
  id BIGSERIAL PRIMARY KEY,
  created_at TEXT COLLATE "C" NOT NULL,
  updated_at TEXT COLLATE "C" NOT NULL,
  name TEXT COLLATE "C" NOT NULL,
  stage TEXT COLLATE "C" NOT NULL DEFAULT 'watchlist',
  genre TEXT COLLATE "C",
  location TEXT COLLATE "C",
  scout_name TEXT COLLATE "C",
  tiktok_url TEXT COLLATE "C",
  instagram_url TEXT COLLATE "C",
  youtube_url TEXT COLLATE "C",
  spotify_url TEXT COLLATE "C",
  soundcloud_url TEXT COLLATE "C",
  followers_count BIGINT,
  monthly_listeners BIGINT,
  growth_velocity_pct DOUBLE PRECISION,
  engagement_rate_pct DOUBLE PRECISION,
  music_talent DOUBLE PRECISION NOT NULL DEFAULT 0,
  growth_velocity DOUBLE PRECISION NOT NULL DEFAULT 0,
  engagement_quality DOUBLE PRECISION NOT NULL DEFAULT 0,
  original_song_response DOUBLE PRECISION NOT NULL DEFAULT 0,
  brand_personality DOUBLE PRECISION NOT NULL DEFAULT 0,
  content_consistency DOUBLE PRECISION NOT NULL DEFAULT 0,
  commercial_potential DOUBLE PRECISION NOT NULL DEFAULT 0,
  professionalism DOUBLE PRECISION NOT NULL DEFAULT 0,
  notes TEXT COLLATE "C",
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  next_current_price_cents BIGINT,
  photo_url TEXT COLLATE "C",
  bio TEXT COLLATE "C",
  top_song_url TEXT COLLATE "C",
  song_preview_url TEXT COLLATE "C",
  why_trending TEXT COLLATE "C",
  soundcharts_uuid TEXT COLLATE "C",
  featured_video_id TEXT COLLATE "C",
  soundcharts_synced_at TEXT COLLATE "C",
  deezer_synced_at TEXT COLLATE "C",
  youtube_synced_at TEXT COLLATE "C",
  featured_video_match_type TEXT COLLATE "C",
  youtube_no_match_at TEXT COLLATE "C",
  soundcharts_no_match_at TEXT COLLATE "C",
  high_rating_note TEXT COLLATE "C",
  claimed_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  website_url TEXT COLLATE "C",
  photo_source_type TEXT COLLATE "C",
  photo_source_url TEXT COLLATE "C",
  photo_attribution TEXT COLLATE "C",
  photo_license TEXT COLLATE "C",
  photo_license_url TEXT COLLATE "C",
  photo_uploaded_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  photo_uploaded_at TEXT COLLATE "C",
  photo_rights_confirmed_at TEXT COLLATE "C",
  wikidata_qid TEXT COLLATE "C",
  wikidata_fetched_at TEXT COLLATE "C",
  wikidata_no_match_at TEXT COLLATE "C"
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_artists_soundcharts_uuid ON artists(soundcharts_uuid) WHERE soundcharts_uuid IS NOT NULL;

CREATE TABLE IF NOT EXISTS contact_log (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  type TEXT COLLATE "C" NOT NULL DEFAULT 'note',
  message TEXT COLLATE "C" NOT NULL,
  author TEXT COLLATE "C",
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  follow_up_at TEXT COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_contact_log_artist ON contact_log(artist_id);

CREATE TABLE IF NOT EXISTS artist_field_history (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  field TEXT COLLATE "C" NOT NULL,
  old_value TEXT COLLATE "C",
  new_value TEXT COLLATE "C",
  actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_artist_field_history_artist ON artist_field_history(artist_id);

CREATE TABLE IF NOT EXISTS score_history (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  recorded_at TEXT COLLATE "C" NOT NULL,
  stage TEXT COLLATE "C" NOT NULL,
  breakout_score DOUBLE PRECISION NOT NULL,
  followers_count BIGINT,
  monthly_listeners BIGINT,
  growth_velocity_pct DOUBLE PRECISION,
  engagement_rate_pct DOUBLE PRECISION,
  music_talent DOUBLE PRECISION NOT NULL,
  growth_velocity DOUBLE PRECISION NOT NULL,
  engagement_quality DOUBLE PRECISION NOT NULL,
  original_song_response DOUBLE PRECISION NOT NULL,
  brand_personality DOUBLE PRECISION NOT NULL,
  content_consistency DOUBLE PRECISION NOT NULL,
  commercial_potential DOUBLE PRECISION NOT NULL,
  professionalism DOUBLE PRECISION NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_score_history_artist ON score_history(artist_id);

CREATE TABLE IF NOT EXISTS agreements (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  updated_at TEXT COLLATE "C" NOT NULL,
  type TEXT COLLATE "C" NOT NULL,
  status TEXT COLLATE "C" NOT NULL DEFAULT 'draft',
  start_date TEXT COLLATE "C",
  end_date TEXT COLLATE "C",
  commission_pct DOUBLE PRECISION,
  investment_amount_cents BIGINT,
  notes TEXT COLLATE "C",
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  sponsorship_commission_pct DOUBLE PRECISION,
  touring_commission_pct DOUBLE PRECISION,
  masters_owned_by TEXT COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_agreements_artist ON agreements(artist_id);

CREATE TABLE IF NOT EXISTS revenue_entries (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  agreement_id BIGINT REFERENCES agreements(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  recorded_at TEXT COLLATE "C" NOT NULL,
  source TEXT COLLATE "C" NOT NULL,
  gross_amount_cents BIGINT NOT NULL,
  commission_pct_applied DOUBLE PRECISION,
  commission_amount_cents BIGINT,
  notes TEXT COLLATE "C",
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_revenue_artist ON revenue_entries(artist_id);

CREATE TABLE IF NOT EXISTS investment_entries (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  agreement_id BIGINT REFERENCES agreements(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  recorded_at TEXT COLLATE "C" NOT NULL,
  category TEXT COLLATE "C" NOT NULL,
  amount_cents BIGINT NOT NULL,
  notes TEXT COLLATE "C",
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_investment_artist ON investment_entries(artist_id);

CREATE TABLE IF NOT EXISTS next_price_history (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  recorded_at TEXT COLLATE "C" NOT NULL,
  price_cents BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_next_price_history_artist ON next_price_history(artist_id);

CREATE TABLE IF NOT EXISTS next_holdings (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  shares DOUBLE PRECISION NOT NULL DEFAULT 0,
  cost_basis_cents BIGINT NOT NULL DEFAULT 0,
  updated_at TEXT COLLATE "C" NOT NULL,
  UNIQUE(user_id, artist_id)
);
CREATE INDEX IF NOT EXISTS idx_next_holdings_user ON next_holdings(user_id);

CREATE TABLE IF NOT EXISTS next_watchlist (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  alerts_enabled BIGINT NOT NULL DEFAULT 1,
  UNIQUE(user_id, artist_id)
);
CREATE INDEX IF NOT EXISTS idx_next_watchlist_user ON next_watchlist(user_id);

CREATE TABLE IF NOT EXISTS notification_reads (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_key TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE(user_id, notification_key)
);
CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id);

CREATE TABLE IF NOT EXISTS analytics_events (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT COLLATE "C" NOT NULL,
  metadata TEXT COLLATE "C",
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_events_user ON analytics_events(user_id);
CREATE INDEX IF NOT EXISTS idx_analytics_events_type ON analytics_events(event_type);

CREATE TABLE IF NOT EXISTS preview_listens (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  event TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_preview_listens_user_artist ON preview_listens(user_id, artist_id);

CREATE TABLE IF NOT EXISTS next_transactions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  type TEXT COLLATE "C" NOT NULL,
  shares DOUBLE PRECISION NOT NULL,
  price_cents_per_share BIGINT NOT NULL,
  credits_delta_cents BIGINT NOT NULL,
  realized_pnl_cents BIGINT,
  listened_before_buy BIGINT
);
CREATE INDEX IF NOT EXISTS idx_next_transactions_user ON next_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_next_transactions_artist ON next_transactions(artist_id);
CREATE INDEX IF NOT EXISTS idx_next_transactions_user_created ON next_transactions(user_id, created_at);

CREATE TABLE IF NOT EXISTS trade_idempotency_keys (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT COLLATE "C" NOT NULL,
  status BIGINT NOT NULL,
  response_json TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE(user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS next_founding_believers (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  purchased_at TEXT COLLATE "C" NOT NULL,
  followers_count BIGINT,
  monthly_listeners BIGINT,
  next_score DOUBLE PRECISION NOT NULL,
  next_price_cents BIGINT NOT NULL,
  discovery_rank BIGINT NOT NULL,
  UNIQUE(user_id, artist_id)
);
CREATE INDEX IF NOT EXISTS idx_founding_believers_artist ON next_founding_believers(artist_id);

CREATE TABLE IF NOT EXISTS discovery_runs (
  id BIGSERIAL PRIMARY KEY,
  started_at TEXT COLLATE "C" NOT NULL,
  completed_at TEXT COLLATE "C",
  status TEXT COLLATE "C" NOT NULL DEFAULT 'running',
  searched_count BIGINT NOT NULL DEFAULT 0,
  candidates_found BIGINT NOT NULL DEFAULT 0,
  error TEXT COLLATE "C",
  source TEXT COLLATE "C" NOT NULL DEFAULT 'soundcharts',
  quota_used BIGINT,
  rejected_not_official_release BIGINT,
  rejected_below_min_views BIGINT,
  rejected_no_subscriber_count BIGINT,
  rejected_subscriber_out_of_band BIGINT,
  rejected_below_momentum_threshold BIGINT,
  best_rejected_momentum_score DOUBLE PRECISION,
  rejected_duplicate_soundcharts_match BIGINT
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id BIGSERIAL PRIMARY KEY,
  started_at TEXT COLLATE "C" NOT NULL,
  completed_at TEXT COLLATE "C",
  status TEXT COLLATE "C" NOT NULL DEFAULT 'running',
  checked_count BIGINT NOT NULL DEFAULT 0,
  updated_count BIGINT NOT NULL DEFAULT 0,
  failed_count BIGINT NOT NULL DEFAULT 0,
  error TEXT COLLATE "C",
  source TEXT COLLATE "C" NOT NULL DEFAULT 'soundcharts',
  no_match_count BIGINT,
  error_count BIGINT,
  last_error TEXT COLLATE "C"
);

CREATE TABLE IF NOT EXISTS sync_failures (
  id BIGSERIAL PRIMARY KEY,
  run_id BIGINT NOT NULL REFERENCES sync_runs(id) ON DELETE CASCADE,
  source TEXT COLLATE "C" NOT NULL,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  artist_name TEXT COLLATE "C" NOT NULL,
  error TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_failures_run ON sync_failures(run_id);
CREATE INDEX IF NOT EXISTS idx_sync_failures_source ON sync_failures(source);

CREATE TABLE IF NOT EXISTS youtube_quota_usage (
  id BIGSERIAL PRIMARY KEY,
  quota_day TEXT COLLATE "C" NOT NULL,
  units BIGINT NOT NULL,
  endpoint TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_youtube_quota_usage_day ON youtube_quota_usage(quota_day);

CREATE TABLE IF NOT EXISTS error_reports (
  id BIGSERIAL PRIMARY KEY,
  source TEXT COLLATE "C" NOT NULL,
  message TEXT COLLATE "C" NOT NULL,
  stack TEXT COLLATE "C",
  digest TEXT COLLATE "C",
  path TEXT COLLATE "C",
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_error_reports_created ON error_reports(created_at);

-- discovery_candidates: SQLite went through a one-time table-rebuild
-- migration (soundcharts_uuid NOT NULL UNIQUE -> nullable, to support
-- YouTube-sourced candidates). This is a fresh database, so it's created
-- directly in its final shape — no rebuild needed.
CREATE TABLE IF NOT EXISTS discovery_candidates (
  id BIGSERIAL PRIMARY KEY,
  source TEXT COLLATE "C" NOT NULL DEFAULT 'soundcharts',
  soundcharts_uuid TEXT COLLATE "C",
  name TEXT COLLATE "C" NOT NULL,
  photo_url TEXT COLLATE "C",
  country TEXT COLLATE "C",
  followers_count BIGINT,
  followers_7d_ago BIGINT,
  followers_30d_ago BIGINT,
  growth_7d_pct DOUBLE PRECISION,
  growth_30d_pct DOUBLE PRECISION,
  yt_video_id TEXT COLLATE "C",
  yt_channel_id TEXT COLLATE "C",
  yt_channel_title TEXT COLLATE "C",
  yt_genre TEXT COLLATE "C",
  yt_view_count BIGINT,
  yt_like_count BIGINT,
  yt_comment_count BIGINT,
  yt_published_at TEXT COLLATE "C",
  yt_channel_subscriber_count BIGINT,
  yt_channel_view_count BIGINT,
  yt_views_per_day DOUBLE PRECISION,
  yt_like_rate DOUBLE PRECISION,
  yt_comment_rate DOUBLE PRECISION,
  yt_views_per_subscriber DOUBLE PRECISION,
  yt_hype_comment_rate DOUBLE PRECISION,
  yt_comments_analyzed BIGINT,
  yt_example_comment_1 TEXT COLLATE "C",
  yt_example_comment_1_likes BIGINT,
  yt_example_comment_2 TEXT COLLATE "C",
  yt_example_comment_2_likes BIGINT,
  -- Legacy: the blended YouTube momentum score this column stored was
  -- removed pre-beta (lib/youtube-momentum.ts). Never populated by new
  -- scans; kept only so old row data (if migrated from SQLite) has somewhere
  -- to land.
  momentum_score DOUBLE PRECISION,
  flagged_reason TEXT COLLATE "C" NOT NULL,
  status TEXT COLLATE "C" NOT NULL DEFAULT 'new',
  discovered_at TEXT COLLATE "C" NOT NULL,
  reviewed_at TEXT COLLATE "C",
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  artist_id BIGINT REFERENCES artists(id) ON DELETE SET NULL,
  discovery_run_id BIGINT REFERENCES discovery_runs(id) ON DELETE SET NULL,
  submitted_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  submission_url TEXT COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_status ON discovery_candidates(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_candidates_soundcharts_uuid
  ON discovery_candidates(soundcharts_uuid) WHERE soundcharts_uuid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_candidates_yt_channel
  ON discovery_candidates(yt_channel_id) WHERE yt_channel_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS discovery_candidate_history (
  id BIGSERIAL PRIMARY KEY,
  candidate_id BIGINT NOT NULL REFERENCES discovery_candidates(id) ON DELETE CASCADE,
  from_status TEXT COLLATE "C",
  to_status TEXT COLLATE "C" NOT NULL,
  actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_discovery_candidate_history_candidate ON discovery_candidate_history(candidate_id);

CREATE TABLE IF NOT EXISTS artist_claims (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT COLLATE "C",
  status TEXT COLLATE "C" NOT NULL DEFAULT 'pending',
  created_at TEXT COLLATE "C" NOT NULL,
  reviewed_at TEXT COLLATE "C",
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_artist_claims_artist ON artist_claims(artist_id);
CREATE INDEX IF NOT EXISTS idx_artist_claims_user ON artist_claims(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_artist_claims_pending_unique
  ON artist_claims(artist_id, user_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS feed_events (
  id BIGSERIAL PRIMARY KEY,
  event_type TEXT COLLATE "C" NOT NULL,
  actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  artist_id BIGINT REFERENCES artists(id) ON DELETE CASCADE,
  ref_type TEXT COLLATE "C",
  ref_id BIGINT,
  visibility TEXT COLLATE "C" NOT NULL DEFAULT 'public',
  metadata TEXT COLLATE "C",
  dedupe_key TEXT COLLATE "C",
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feed_events_created ON feed_events(created_at);
CREATE INDEX IF NOT EXISTS idx_feed_events_artist ON feed_events(artist_id);
CREATE INDEX IF NOT EXISTS idx_feed_events_type ON feed_events(event_type);
CREATE UNIQUE INDEX IF NOT EXISTS idx_feed_events_dedupe ON feed_events(dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS feed_reactions (
  id BIGSERIAL PRIMARY KEY,
  feed_event_id BIGINT NOT NULL REFERENCES feed_events(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction_type TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE(feed_event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_feed_reactions_event ON feed_reactions(feed_event_id);
CREATE INDEX IF NOT EXISTS idx_feed_reactions_user ON feed_reactions(user_id);

CREATE TABLE IF NOT EXISTS feed_reaction_taps (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feed_reaction_taps_user ON feed_reaction_taps(user_id);

CREATE TABLE IF NOT EXISTS feed_user_posts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  body TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  deleted_at TEXT COLLATE "C",
  hidden_at TEXT COLLATE "C",
  hidden_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_feed_user_posts_user ON feed_user_posts(user_id);
CREATE INDEX IF NOT EXISTS idx_feed_user_posts_artist ON feed_user_posts(artist_id);

CREATE TABLE IF NOT EXISTS feed_post_reports (
  id BIGSERIAL PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES feed_user_posts(id) ON DELETE CASCADE,
  reporter_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE(post_id, reporter_user_id)
);
`,
  },
  {
    // Database snapshots taken by lib/db-backup.ts — each row is one whole
    // gzipped logical export of every other table. Kept in the database so
    // "back up now" needs no extra storage service; downloadable from the
    // admin Backups page for a copy that lives somewhere else.
    id: '002_db_snapshots',
    sql: `
CREATE TABLE IF NOT EXISTS db_snapshots (
  id BIGSERIAL PRIMARY KEY,
  created_at TEXT COLLATE "C" NOT NULL,
  file_name TEXT COLLATE "C" NOT NULL UNIQUE,
  kind TEXT COLLATE "C" NOT NULL DEFAULT 'scheduled',
  size_bytes BIGINT NOT NULL,
  row_count BIGINT NOT NULL,
  data BYTEA NOT NULL
);
`,
  },
  {
    // Small process-independent settings the app generates for itself and
    // every instance must agree on — currently just the session-signing
    // secret when SESSION_SECRET isn't configured (see lib/auth.ts).
    id: '003_app_settings',
    sql: `
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT COLLATE "C" PRIMARY KEY,
  value TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
`,
  },
  {
    // Private leagues: a small group of friends who compete with each other
    // instead of (as well as) the whole site. Joining is by invite code
    // only — a league never appears in any public list.
    id: '004_leagues',
    sql: `
CREATE TABLE IF NOT EXISTS next_leagues (
  id BIGSERIAL PRIMARY KEY,
  name TEXT COLLATE "C" NOT NULL,
  invite_code TEXT COLLATE "C" NOT NULL UNIQUE,
  owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE TABLE IF NOT EXISTS next_league_members (
  id BIGSERIAL PRIMARY KEY,
  league_id BIGINT NOT NULL REFERENCES next_leagues(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT COLLATE "C" NOT NULL,
  UNIQUE (league_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_next_league_members_user ON next_league_members(user_id);
`,
  },
  {
    // The genres a player said they listen to (onboarding or Settings), as a
    // JSON array of labels. NULL = never asked / skipped.
    id: '005_genre_prefs',
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS next_genre_prefs TEXT COLLATE "C";
`,
  },
  {
    // Scout Score transparency: the Scout's public reasoning, when the
    // ratings last changed and who changed them; each score_history row
    // also records who made that change and the reasoning at the time.
    id: '006_score_rationale',
    sql: `
ALTER TABLE artists ADD COLUMN IF NOT EXISTS score_rationale TEXT COLLATE "C";
ALTER TABLE artists ADD COLUMN IF NOT EXISTS scored_at TEXT COLLATE "C";
ALTER TABLE artists ADD COLUMN IF NOT EXISTS scored_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE score_history ADD COLUMN IF NOT EXISTS changed_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE score_history ADD COLUMN IF NOT EXISTS rationale TEXT COLLATE "C";
UPDATE artists SET scored_at = created_at WHERE scored_at IS NULL;
`,
  },
  {
    // Editorial collections: staff-curated, titled lists of artists with a
    // short note on each ("Bedroom pop to watch"). Editorial only — no paid
    // placement.
    id: '007_collections',
    sql: `
CREATE TABLE IF NOT EXISTS next_collections (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT COLLATE "C" NOT NULL UNIQUE,
  title TEXT COLLATE "C" NOT NULL,
  description TEXT COLLATE "C",
  published BIGINT NOT NULL DEFAULT 0,
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  updated_at TEXT COLLATE "C" NOT NULL
);
CREATE TABLE IF NOT EXISTS next_collection_items (
  id BIGSERIAL PRIMARY KEY,
  collection_id BIGINT NOT NULL REFERENCES next_collections(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  position BIGINT NOT NULL,
  note TEXT COLLATE "C",
  UNIQUE (collection_id, artist_id)
);
`,
  },
  {
    // Requests about an artist profile: corrections, rating reviews and
    // opt-outs from the claimed artist; impersonation reports and claim
    // disputes from anyone signed in. Reviewed by staff in /artist-requests.
    id: '008_artist_requests',
    sql: `
CREATE TABLE IF NOT EXISTS artist_requests (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT COLLATE "C" NOT NULL,
  message TEXT COLLATE "C" NOT NULL,
  from_owner BIGINT NOT NULL DEFAULT 0,
  status TEXT COLLATE "C" NOT NULL DEFAULT 'open',
  created_at TEXT COLLATE "C" NOT NULL,
  resolved_at TEXT COLLATE "C",
  resolved_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_artist_requests_status ON artist_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_artist_requests_artist ON artist_requests(artist_id);
`,
  },
  {
    // Beta feedback from players (/next/feedback): what they liked, what
    // confused them, whether they understood the scoring.
    id: '009_beta_feedback',
    sql: `
CREATE TABLE IF NOT EXISTS beta_feedback (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  page TEXT COLLATE "C",
  understood_scoring TEXT COLLATE "C",
  enjoyed TEXT COLLATE "C",
  confused TEXT COLLATE "C",
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_beta_feedback_created ON beta_feedback(created_at);
`,
  },
  {
    // Security hardening:
    //  - session_version: every session token carries it; bumping it (on a
    //    password change/reset or "log out other devices") ends every
    //    other session at once.
    //  - login_attempts: failed logins per email and per network address
    //    (both stored only as SHA-256 hashes) for rate limiting.
    //  - admin_audit_log: who did what in the admin/staff tools.
    id: '010_security',
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version BIGINT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGSERIAL PRIMARY KEY,
  email_key TEXT COLLATE "C" NOT NULL,
  ip_key TEXT COLLATE "C",
  kind TEXT COLLATE "C" NOT NULL,
  ok BIGINT NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email ON login_attempts(email_key, created_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip_key, created_at);
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT COLLATE "C" NOT NULL,
  target_type TEXT COLLATE "C",
  target_id TEXT COLLATE "C",
  detail TEXT COLLATE "C",
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log(created_at);
`,
  },
  {
    // Social notifications (league joins, artist updates) and weekly
    // challenge notifications as their own opt-out categories; per-player
    // feed controls (hide one item, mute an artist).
    id: '011_social_notifications_feed_controls',
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_social BIGINT NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_challenges BIGINT NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS feed_hidden (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feed_event_id BIGINT NOT NULL REFERENCES feed_events(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE (user_id, feed_event_id)
);
CREATE TABLE IF NOT EXISTS feed_muted_artists (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id BIGINT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE (user_id, artist_id)
);
`,
  },
  {
    // Every email the app tries to send, and how it went — so a lost
    // verification or reset email is visible (admin Email page) instead of
    // silent, and so the daily send count can keep room under the
    // provider's daily cap for the emails that matter most.
    id: '012_email_log',
    sql: `
CREATE TABLE IF NOT EXISTS email_log (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT COLLATE "C" NOT NULL,
  -- CASCADE: deleting an account deletes its email records (and address).
  user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
  to_email TEXT COLLATE "C" NOT NULL,
  subject TEXT COLLATE "C" NOT NULL,
  status TEXT COLLATE "C" NOT NULL,
  attempts BIGINT NOT NULL DEFAULT 0,
  provider_id TEXT COLLATE "C",
  error TEXT COLLATE "C",
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_log(created_at);
CREATE INDEX IF NOT EXISTS idx_email_log_status ON email_log(status, created_at);
`,
  },
  {
    // Per-person invite codes for the invite-only beta: each works once,
    // carries a label saying who it's for, and records who used it.
    id: '013_beta_invites',
    sql: `
CREATE TABLE IF NOT EXISTS beta_invites (
  id BIGSERIAL PRIMARY KEY,
  code TEXT COLLATE "C" NOT NULL UNIQUE,
  label TEXT COLLATE "C",
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  used_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  used_at TEXT COLLATE "C",
  revoked_at TEXT COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_beta_invites_used ON beta_invites(used_at);
`,
  },
  {
    // NEXT Pro willingness-to-pay survey (no payments exist): one answer
    // per player, editable.
    id: '014_pro_interest',
    sql: `
CREATE TABLE IF NOT EXISTS pro_interest (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  features TEXT COLLATE "C" NOT NULL,
  top_feature TEXT COLLATE "C",
  intent TEXT COLLATE "C" NOT NULL,
  too_cheap_cents BIGINT,
  bargain_cents BIGINT,
  expensive_cents BIGINT,
  too_expensive_cents BIGINT,
  comment TEXT COLLATE "C",
  created_at TEXT COLLATE "C" NOT NULL,
  updated_at TEXT COLLATE "C" NOT NULL
);
`,
  },
  {
    // Phase 0 trade-precision fix (see lib/next-market.ts): prices are kept at full precision instead of
    // being rounded to whole cents on every trade, and share quantities become exact decimals instead of
    // floating point. Existing values convert through their exact text form (float8 → text → numeric
    // keeps every digit; a direct float8 → numeric cast would drop some), so no balance, holding or past
    // transaction changes. Whole-cent columns (credits, cost basis, P&L) are untouched.
    id: '015_precise_prices_and_shares',
    sql: `
ALTER TABLE artists ALTER COLUMN next_current_price_cents TYPE NUMERIC(30,12) USING next_current_price_cents::numeric;
ALTER TABLE next_price_history ALTER COLUMN price_cents TYPE NUMERIC(30,12) USING price_cents::numeric;
ALTER TABLE next_holdings ALTER COLUMN shares TYPE NUMERIC(38,18) USING shares::text::numeric;
ALTER TABLE next_transactions ALTER COLUMN shares TYPE NUMERIC(38,18) USING shares::text::numeric;
`,
  },
  {
    // Phase 1 market maker (lib/next-market.ts, docs/PHASE-1-REPORT.md): each artist's curve state and
    // reserve, the 0.5% buy fee, a double-entry Credit ledger, admin-approved depth changes, reconciliation
    // runs, and a snapshot taken at migration time that proves nothing anyone owned changed. Balances,
    // holdings, prices and history are not modified: only new columns and rows are written.
    id: '016_market_maker_ledger',
    sql: `
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_depth_cents NUMERIC(30,6) NOT NULL DEFAULT 20000000;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_anchor_price_cents NUMERIC(30,12);
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_shares_outstanding NUMERIC(38,18) NOT NULL DEFAULT 0;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_retired_shares NUMERIC(38,18) NOT NULL DEFAULT 0;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_reserve_cents BIGINT NOT NULL DEFAULT 0;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_listing_rule TEXT COLLATE "C" NOT NULL DEFAULT 'uniform';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_trading_halted_at TEXT COLLATE "C";
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_trading_halt_reason TEXT COLLATE "C";
ALTER TABLE next_transactions ADD COLUMN IF NOT EXISTS fee_cents BIGINT NOT NULL DEFAULT 0;

-- Double-entry Credit ledger: every entry_id's rows sum to zero. Accounts: 'user:<id>', 'reserve:<artist id>',
-- 'fees' (the fee pool), 'issuance' (Credits given to players), 'opening_reserve' and 'liquidity' (virtual
-- Credits that fund reserves at migration and on approved depth increases), 'retired' (deleted accounts or
-- artists). Ids are kept without foreign keys: the ledger outlives what it describes.
CREATE TABLE IF NOT EXISTS next_ledger (
  id BIGSERIAL PRIMARY KEY,
  entry_id TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  account TEXT COLLATE "C" NOT NULL,
  amount_cents BIGINT NOT NULL,
  kind TEXT COLLATE "C" NOT NULL,
  user_id BIGINT,
  artist_id BIGINT,
  transaction_id BIGINT,
  memo TEXT COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_next_ledger_account ON next_ledger(account);
CREATE INDEX IF NOT EXISTS idx_next_ledger_entry ON next_ledger(entry_id);

CREATE TABLE IF NOT EXISTS next_depth_changes (
  id BIGSERIAL PRIMARY KEY,
  artist_id BIGINT NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  approved_by_user_id BIGINT,
  note TEXT COLLATE "C",
  price_cents NUMERIC(30,12) NOT NULL,
  shares_outstanding NUMERIC(38,18) NOT NULL,
  old_depth_cents NUMERIC(30,6) NOT NULL,
  new_depth_cents NUMERIC(30,6) NOT NULL,
  old_anchor_cents NUMERIC(30,12) NOT NULL,
  new_anchor_cents NUMERIC(30,12) NOT NULL,
  reserve_before_cents BIGINT NOT NULL,
  owed_after_cents NUMERIC(30,6) NOT NULL,
  top_up_cents BIGINT NOT NULL,
  from_fee_pool_cents BIGINT NOT NULL,
  from_liquidity_cents BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_next_depth_changes_artist ON next_depth_changes(artist_id, created_at);

CREATE TABLE IF NOT EXISTS next_reconciliation_runs (
  id BIGSERIAL PRIMARY KEY,
  run_at TEXT COLLATE "C" NOT NULL,
  ok INTEGER NOT NULL,
  summary_json TEXT COLLATE "C" NOT NULL
);

-- What everyone owned at the moment of migration, so verifyMarketMigration can prove it is unchanged.
CREATE TABLE IF NOT EXISTS next_market_migration_snapshot (
  id BIGSERIAL PRIMARY KEY,
  recorded_at TEXT COLLATE "C" NOT NULL,
  kind TEXT COLLATE "C" NOT NULL,             -- 'balance' | 'holding' | 'artist' | 'count_transactions' | 'count_price_history'
  user_id BIGINT,
  artist_id BIGINT,
  credits_cents BIGINT,
  shares NUMERIC(38,18),
  price_cents NUMERIC(30,12),
  cost_basis_cents BIGINT,
  count_value BIGINT
);
` + MARKET_ACCOUNTING_INIT_SQL,
  },
  {
    // Phase 2 (docs/PHASE-2-PLAN.md): one row per committed market change — a trade, a listing, a depth
    // change, a pause or resume — written in the SAME transaction as the change while the artist row is
    // locked, so per artist the sequence order is the commit order. Pages poll a fingerprint of this table
    // and re-render when it moves; the public trade tape and candles read from it. No user id is stored:
    // the tape is anonymous. Existing trades are backfilled so history shows from day one.
    id: '017_market_events',
    sql: `
CREATE TABLE IF NOT EXISTS next_market_events (
  id BIGSERIAL PRIMARY KEY,                    -- the event sequence number ("seq" in lib/market-events.ts)
  created_at TEXT COLLATE "C" NOT NULL,
  artist_id BIGINT NOT NULL,
  kind TEXT COLLATE "C" NOT NULL,              -- 'trade' | 'listed' | 'depth' | 'halt' | 'resume'
  side TEXT COLLATE "C",                       -- trades: 'buy' | 'sell'
  credits_cents BIGINT,                        -- trades: Credits paid (buy, fee included) or received (sell)
  fee_cents BIGINT,
  shares NUMERIC(38,18),
  fill_price_cents NUMERIC(30,12),             -- trades: average price per share along the curve
  price_after_cents NUMERIC(30,12),            -- the market price after the change
  depth_cents NUMERIC(30,6),
  transaction_id BIGINT
);
CREATE INDEX IF NOT EXISTS idx_next_market_events_artist ON next_market_events(artist_id, id);
CREATE INDEX IF NOT EXISTS idx_next_market_events_tx ON next_market_events(transaction_id);
` + MARKET_EVENTS_BACKFILL_SQL,
  },
  {
    // Hide the established stars from NEXT before the beta, at the owner's request (3 Dec 2026). The same
    // off-the-market state as Admin → NEXT roster and an artist's opt-out (stage 'passed'): gone from Discover,
    // search, the Feed and collections; no new buys; anyone holding shares keeps the page and can sell. Prices,
    // holdings and history are untouched. Each hidden artist gets a note on its log and an audit-log entry.
    // Relist any of them from Admin → NEXT roster.
    id: '018_hide_established_artists',
    sql: `
WITH hidden AS (
  UPDATE artists SET stage = 'passed', updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  WHERE name IN (${ESTABLISHED_ARTISTS_HIDDEN_BEFORE_BETA.map(sqlString).join(', ')}) AND stage <> 'passed'
  RETURNING id
), noted AS (
  INSERT INTO contact_log (artist_id, created_at, type, message, author)
  SELECT id, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'note',
         'Hidden from NEXT before the beta: an established artist (holders can still sell). Relist from Admin → NEXT roster.', 'System (migration 018)'
  FROM hidden
)
INSERT INTO admin_audit_log (actor_id, action, target_type, target_id, detail, created_at)
SELECT NULL, 'artist_hidden_from_next', 'artist', id::text, 'established artist hidden before the beta (migration 018, owner''s request)',
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM hidden;
`,
  },
  {
    // Whether an artist's NEXT Score is still the public-data draft it was approved with (shown as "Score from
    // public data — Scout review pending") or a Scout's own rating (null). See approveDiscoveryCandidate.
    id: '019_artist_score_source',
    sql: `ALTER TABLE artists ADD COLUMN IF NOT EXISTS score_source TEXT COLLATE "C";`,
  },
  {
    // Account types (lib/account-types.ts). Every player is exactly one of: a Trader (backs artists with
    // Credits), an Artist (their own profile; can't trade) or a Scout (finds and rates artists; can't trade).
    // Chosen once at onboarding and then locked — only an admin can change it, and that is logged. Artist and
    // Scout need approval; their application is kept in account_applications. Everyone who signed up before
    // this existed was a Trader, so they stay one. Staff (internal/admin) are unaffected either way.
    id: '020_account_types',
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type TEXT COLLATE "C";
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status TEXT COLLATE "C";
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type_set_at TEXT COLLATE "C";
UPDATE users SET account_type = 'trader', account_status = 'approved', account_type_set_at = created_at WHERE account_type IS NULL;
CREATE TABLE IF NOT EXISTS account_applications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT COLLATE "C" NOT NULL,
  status TEXT COLLATE "C" NOT NULL,
  answers_json TEXT NOT NULL,
  artist_id BIGINT REFERENCES artists(id) ON DELETE SET NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT COLLATE "C",
  review_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_account_applications_status ON account_applications (status, created_at);
CREATE INDEX IF NOT EXISTS idx_account_applications_user ON account_applications (user_id, created_at);
`,
  },
  {
    // Artist and Scout profiles (lib/profile-social.ts): their own posts, which anyone signed in can like and
    // comment on; follows; and reports. Nothing is ever hard-deleted by moderation (hidden_at), so a report
    // always points at something real.
    id: '021_profile_social',
    sql: `
CREATE TABLE IF NOT EXISTS profile_posts (
  id BIGSERIAL PRIMARY KEY,
  author_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  link_url TEXT,
  created_at TEXT COLLATE "C" NOT NULL,
  deleted_at TEXT COLLATE "C",
  hidden_at TEXT COLLATE "C",
  hidden_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_posts_author ON profile_posts (author_id, created_at);
CREATE TABLE IF NOT EXISTS profile_post_comments (
  id BIGSERIAL PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES profile_posts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  deleted_at TEXT COLLATE "C",
  hidden_at TEXT COLLATE "C",
  hidden_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_post_comments_post ON profile_post_comments (post_id, created_at);
CREATE INDEX IF NOT EXISTS idx_profile_post_comments_user ON profile_post_comments (user_id, created_at);
CREATE TABLE IF NOT EXISTS profile_post_likes (
  id BIGSERIAL PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES profile_posts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS profile_follows (
  id BIGSERIAL PRIMARY KEY,
  follower_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE (follower_id, followee_id)
);
CREATE INDEX IF NOT EXISTS idx_profile_follows_followee ON profile_follows (followee_id, created_at);
CREATE TABLE IF NOT EXISTS profile_reports (
  id BIGSERIAL PRIMARY KEY,
  target_kind TEXT COLLATE "C" NOT NULL,
  target_id BIGINT NOT NULL,
  reporter_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TEXT COLLATE "C" NOT NULL,
  UNIQUE (target_kind, target_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_profile_reports_target ON profile_reports (target_kind, target_id);
`,
  },
  {
    // NEXT is US-only for now (lib/us-only.ts). The country a YouTube channel lists on its About page, recorded by
    // the discovery scan (yt_channel_country) and on the artist (country_code: ISO code, or '' when the channel
    // doesn't say). NULL means never checked.
    id: '022_artist_country',
    sql: `
ALTER TABLE discovery_candidates ADD COLUMN IF NOT EXISTS yt_channel_country TEXT COLLATE "C";
ALTER TABLE artists ADD COLUMN IF NOT EXISTS country_code TEXT COLLATE "C";
`,
  },
  {
    // Why an artist looks AI-generated (lib/ai-music.ts), found by the roster check; NULL = checked and fine, or
    // never checked. Shown on Admin → NEXT roster so the owner can hide them.
    id: '023_artist_ai_flag',
    sql: `ALTER TABLE artists ADD COLUMN IF NOT EXISTS ai_flag TEXT;`,
  },
  {
    // Artists join NEXT themselves (lib/artist-signup.ts): an Artist application carries a one-off code the artist
    // puts in their YouTube or Instagram bio to prove it's them (checked automatically on YouTube, by staff
    // elsewhere), and the version of the Artist Terms they accepted.
    id: '024_artist_signup',
    sql: `
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS verification_code TEXT COLLATE "C";
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS verification_checked_at TEXT COLLATE "C";
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS verification_check_note TEXT COLLATE "C";
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS verified_at TEXT COLLATE "C";
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS verified_via TEXT COLLATE "C";
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS verified_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS artist_terms_version TEXT COLLATE "C";
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS artist_terms_accepted_at TEXT COLLATE "C";
`,
  },
  {
    // Every player has a social profile (lib/profile-social.ts): a short bio, an uploaded photo (resized and
    // stripped of metadata, stored here rather than as someone else's link), and blocking.
    id: '025_social_profiles',
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT;
CREATE TABLE IF NOT EXISTS uploaded_images (
  id BIGSERIAL PRIMARY KEY,
  owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT COLLATE "C" NOT NULL,
  content_type TEXT COLLATE "C" NOT NULL,
  bytes BYTEA NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uploaded_images_owner ON uploaded_images (owner_id, purpose);
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT COLLATE "C" NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks (blocked_id);
`,
  },
  {
    // Staff can suspend an account that breaks the content rules (lib/suspension.ts; Terms §5): it's signed out,
    // can't sign in, and everything it posted stops showing. Reversible; every change is in the audit log.
    // Plus the public Support page's messages.
    id: '026_suspensions_support',
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at TEXT COLLATE "C";
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_reason TEXT;
-- Messages from the public Support page (lib/support.ts): anyone can send one, signed in or not.
CREATE TABLE IF NOT EXISTS support_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT COLLATE "C" NOT NULL,
  topic TEXT COLLATE "C" NOT NULL,
  message TEXT NOT NULL,
  ip_key TEXT COLLATE "C",
  created_at TEXT COLLATE "C" NOT NULL,
  handled_at TEXT COLLATE "C",
  handled_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_support_requests_open ON support_requests (handled_at, created_at);
-- An artist retired from NEXT with every holder paid out (lib/artist-retirement.ts). Kept, never deleted.
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_retired_at TEXT COLLATE "C";
-- On NEXT at all (lib/next-listing.ts): off for a retired artist, and for Scout-added artists while NEXT lists only
-- artists who joined. Everyone already listed stays listed.
ALTER TABLE artists ADD COLUMN IF NOT EXISTS next_listed BOOLEAN NOT NULL DEFAULT TRUE;
-- Push notification addresses from the iPhone app (lib/push.ts): one row per device, deleted with the account.
CREATE TABLE IF NOT EXISTS push_tokens (
  token TEXT COLLATE "C" PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT COLLATE "C" NOT NULL,
  created_at TEXT COLLATE "C" NOT NULL,
  last_seen_at TEXT COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens (user_id);
`,
  },
  {
    // Profile posts go on the Feed (lib/profile-social.ts createPost). This brings the last two weeks' posts along,
    // oldest first so the Feed keeps their order; dedupe_key makes it safe to run on any database.
    id: '027_profile_posts_on_feed',
    sql: `
INSERT INTO feed_events (event_type, actor_user_id, artist_id, ref_type, ref_id, visibility, dedupe_key, created_at)
SELECT 'profile_post', p.author_id,
  (SELECT a.id FROM artists a WHERE a.claimed_by_user_id = p.author_id AND a.next_listed AND a.next_retired_at IS NULL ORDER BY a.id LIMIT 1),
  'profile_post', p.id, 'public', 'profile_post:' || p.id, p.created_at
FROM profile_posts p JOIN users u ON u.id = p.author_id
WHERE p.deleted_at IS NULL AND p.hidden_at IS NULL
  AND p.created_at >= to_char((now() AT TIME ZONE 'UTC') - interval '14 days', 'YYYY-MM-DD"T"HH24:MI:SS')
ORDER BY p.id
ON CONFLICT DO NOTHING;
`,
  },
];
