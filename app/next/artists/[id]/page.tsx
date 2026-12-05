import { isListedOnNext } from '@/lib/next-listing';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import {
  getArtist, getArtistTradeVolumeCents, getBackerCountsByArtist, getFoundingBelieverCountForArtist,
  getFoundingBelieverRecord, getHolding, getNextArtist, getPendingClaimForUserAndArtist, getRecentBackerCount,
  getNextMarket, getPublicScoreChanges, getScoreHistory, getUserById, getWatchCountsByArtist, isWatchlisted, logEvent,
} from '@/lib/db';
import { getFollowCounts, getProfilePosts, isBlockedEitherWay, isFollowing } from '@/lib/profile-social';
import ProfileFeed, { FollowButton, FollowStateProvider, FollowerCount } from '@/components/next/ProfileFeed';
import ShareLinkButton from '@/components/next/ShareLinkButton';
import ArtistOwnerBar from '@/components/next/ArtistOwnerBar';
import { FOUNDING_EDITION_SPOTS, appBaseUrl, foundingSpotsLeft } from '@/lib/artist-promo';
import { getMarketPulse, getTradeTape } from '@/lib/market-events';
import { getSessionUser } from '@/lib/auth';
import { hubForGenre } from '@/lib/genre-hubs';
import { getArtistAvatarUrl } from '@/lib/artist-image';
import { marketSentiment } from '@/lib/next-market';
import { formatCents, formatPct, pctTone, toneColor } from '@/lib/format';
import SpotifyPreview from '@/components/SpotifyPreview';
import PriceChart from '@/components/PriceChart';
import TradePanel from '@/components/TradePanel';
import { tradeBlockedReason } from '@/lib/trade-eligibility';
import VideoBanner from '@/components/next/VideoBanner';
import WatchButton from '@/components/next/WatchButton';
import InfoTip from '@/components/next/InfoTip';
import ScoreExplainer from '@/components/next/ScoreExplainer';
import ArtistRequestForm from '@/components/next/ArtistRequestForm';
import { PUBLIC_KINDS, REQUEST_KIND_LABELS } from '@/lib/artist-requests';
import TradeTape from '@/components/next/TradeTape';
import LiveMarket from '@/components/next/LiveMarket';
import PriceCandles from '@/components/next/PriceCandles';
import ClaimArtistPanel from '@/components/next/ClaimArtistPanel';
import MobileTradeBar from '@/components/next/MobileTradeBar';
import GuestBackPanel from '@/components/next/GuestBackPanel';
import ArtistAvatar from '@/components/ArtistAvatar';
import YouTubePreviewButton from '@/components/next/YouTubePreviewButton';
import TradeDock from '@/components/next/TradeDock';
import { ArtistTabList, ArtistTabPanel, ArtistTabsProvider } from '@/components/next/ArtistTabs';

// What a shared artist link previews as (iMessage, X, Discord, etc.).
// Built from the public projection only — nothing Scout-internal.
export async function generateMetadata(props: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const params = await props.params;
  const id = Number(params.id);
  const row = Number.isInteger(id) ? await getNextArtist(id) : undefined;
  if (!row) return { title: 'Artist' };
  const { artist } = row;
  const where = [artist.genre, artist.location].filter(Boolean).join(' · ');
  const description = `${artist.name}${where ? ` — ${where}` : ''}. Listen, and back them early on NEXT.`;
  const image = getArtistAvatarUrl(artist) ?? (artist.featured_video_id ? `https://img.youtube.com/vi/${artist.featured_video_id}/hqdefault.jpg` : undefined);
  return {
    title: artist.name,
    description,
    openGraph: { title: `${artist.name} on NEXT`, description, type: 'profile', images: image ? [image] : undefined },
    twitter: { card: image ? 'summary_large_image' : 'summary', title: `${artist.name} on NEXT`, description, images: image ? [image] : undefined },
  };
}

export const dynamic = 'force-dynamic';

// Public-safe view only: name, genre, location, public socials, public
// growth metrics, NEXT Score, NEXT Price. Deliberately excludes stage,
// scout_name, notes, created_by — that's Scout's internal view, not NEXT's.
// Viewable signed out (this is the page shared links land on); the
// personal parts — holding, watch state, claim, trading — need an account.
export default async function NextArtistPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ ref?: string; feedEventId?: string; from?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await getSessionUser();
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  // A trade completed on this page can be attributed back to the Feed card
  // that linked here (see FeedCard.tsx and TradePanel.tsx) — purely
  // additive analytics, never touches trade validation/idempotency/market
  // integrity, all of which lives in executeTrade untouched.
  const feedEventIdParam = Number(searchParams.feedEventId);
  const feedReferralEventId = searchParams.ref === 'feed' && Number.isInteger(feedEventIdParam) ? feedEventIdParam : undefined;
  const row = await getNextArtist(id);
  if (!row) notFound();
  // viaArtistLink: arrived through the artist's own share link (lib/artist-promo.ts) — counted on their dashboard.
  const viaArtistLink = searchParams.from === 'artist';
  await logEvent(user?.id ?? null, 'artist_detail_opened', { artistId: id, ...(user ? {} : { guest: true }), ...(viaArtistLink ? { viaArtistLink: true } : {}) });

  const { artist, score, priceCents, priceHistory } = row;
  // A few things on this page (the Score-contribution breakdown, the claim-
  // ownership check) need raw Artist fields that row.artist deliberately
  // excludes now that it's the public-safe projection (see PublicArtist in
  // lib/types.ts) — fetched here, server-side only, never passed as a prop
  // into a 'use client' component itself (only the derived, already-safe
  // scoreParts/claimState values below are).
  const rawArtist = (await getArtist(id))!;
  const sentiment = marketSentiment(score, priceCents, rawArtist.next_listing_rule);
  const holding = user ? await getHolding(user.id, id) : undefined;
  // An approved Artist who owns this page (they joined, or claimed it): the page is their profile as well as their
  // stock — a Verified badge, Follow, their posts — so it's the one link they share (lib/artist-signup.ts).
  const ownerId = rawArtist.claimed_by_user_id == null ? null : Number(rawArtist.claimed_by_user_id);
  const owner = ownerId != null ? await getUserById(ownerId) : undefined;
  const verifiedArtist = owner?.account_type === 'artist' && owner.account_status === 'approved';
  const isOwner = !!user && verifiedArtist && user.id === ownerId;
  // A block between the viewer and the artist hides the artist's posts and Follow here too (lib/profile-social.ts).
  const blockedWithOwner = !!user && verifiedArtist && ownerId != null && !isOwner && (await isBlockedEitherWay(user.id, ownerId));
  const [ownerPosts, ownerFollows, viewerFollowsOwner] = verifiedArtist && ownerId != null && !blockedWithOwner
    ? await Promise.all([getProfilePosts(ownerId, user?.id ?? null), getFollowCounts(ownerId), user && !isOwner ? isFollowing(user.id, ownerId) : Promise.resolve(false)])
    : [[], { followers: 0, following: 0 }, false];
  const tradeBlocked = user ? (isOwner ? 'This is your stock. Artists don’t trade — share your page so fans can back you.' : tradeBlockedReason(user)) : null;
  // Taken off NEXT (stage 'passed': an opt-out, or hidden from the roster by an admin): the page is gone, except
  // for a player who still holds shares, who keeps it to sell out. Buying is refused either way (executeTrade).
  const delisted = !isListedOnNext(rawArtist);
  if (delisted && !(holding && Number(holding.shares) > 0)) notFound();
  const scoreHistory = await getScoreHistory(id);
  const foundingRecord = user ? await getFoundingBelieverRecord(user.id, id) : undefined;
  const earlyBackerCount = await getFoundingBelieverCountForArtist(id); // ever-first-bought — see the Founding Believer module below
  const currentBackerCount = (await getBackerCountsByArtist())[id] ?? 0; // currently holding shares right now
  const watchCount = (await getWatchCountsByArtist())[id] ?? 0;
  const watching = user ? await isWatchlisted(user.id, id) : false;
  const scoreChanges = await getPublicScoreChanges(id);
  // Previous/next in Discover's default order (highest Score first), so a
  // listener can move straight on to the next artist.
  const ordered = [...(await getNextMarket())].sort((a, b) => b.score - a.score);
  const position = ordered.findIndex((r) => r.artist.id === id);
  const prevArtist = position > 0 ? ordered[position - 1].artist : null;
  const nextArtist = position >= 0 && position < ordered.length - 1 ? ordered[position + 1].artist : null;
  const genreHub = await hubForGenre(row.artist.genre);
  const volumeCents24h = await getArtistTradeVolumeCents(id, 24);
  const recentBackerCount24h = await getRecentBackerCount(id, 24);
  // Phase 2: the anonymous trade tape, and the market fingerprint open pages poll (components/next/LiveMarket).
  const tape = await getTradeTape(id, 12);
  const pulse = await getMarketPulse(id);
  const pollMs = Number(process.env.NEXT_MARKET_POLL_MS) || 7000;
  // Only an Artist account (or staff) is offered "claim this profile" — see the claim route.
  const canClaim = !!user && (user.account_type === 'artist' || user.role === 'internal' || user.role === 'admin');
  const claimState =
    !user
      ? null
      : !canClaim && rawArtist.claimed_by_user_id !== user.id
      ? null
      : rawArtist.claimed_by_user_id == null
      ? ((await getPendingClaimForUserAndArtist(user.id, id)) ? 'pending' as const : 'unclaimed' as const)
      : rawArtist.claimed_by_user_id === user.id
      ? 'owned_by_me' as const
      : 'claimed_by_other' as const;

  // "Today" — the same 24h-window idea DiscoverGrid's "Trending today" sort
  // uses, just computed here for a single artist's price display instead
  // of a sort key.
  const todayCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const todayFirst = priceHistory.filter((p) => new Date(p.recorded_at).getTime() >= todayCutoff)[0]?.price_cents ?? priceHistory[0]?.price_cents ?? priceCents;
  const todayChangePct = todayFirst !== 0 ? ((priceCents - todayFirst) / todayFirst) * 100 : 0;

  const links = [
    { label: 'TikTok', url: artist.tiktok_url },
    { label: 'Instagram', url: artist.instagram_url },
    { label: 'YouTube', url: artist.youtube_url },
    { label: 'Spotify', url: artist.spotify_url },
    { label: 'SoundCloud', url: artist.soundcloud_url },
  ].filter((l): l is { label: string; url: string } => Boolean(l.url));

  const signalCopy =
    sentiment.tone === 'undervalued'
      ? `Our Scouts rate ${artist.name} ${Math.round(sentiment.diff)} points higher than the current NEXT Price implies — the players haven't come around to the Scouts' view yet. If you agree with the Scouts, this is where you'd act; if you don't, they could be wrong.`
      : sentiment.tone === 'overheated'
      ? `The market has priced ${artist.name} ${Math.round(Math.abs(sentiment.diff))} points above our Scouts' rating — players are more excited than the Scouts are. That can mean the Scouts are behind, or the price has run ahead of itself.`
      : null;

  const firstPrice = priceHistory[0]?.price_cents ?? priceCents;
  const allTimeChangePct = firstPrice !== 0 ? ((priceCents - firstPrice) / firstPrice) * 100 : 0;

  // Phone layout (below lg): a compact header (photo with a play button, name), the price and Score in big type,
  // the chart, then tabs (components/next/ArtistTabs) instead of one long column, and a fixed Buy / Sell bar that
  // opens the trade panel as a bottom sheet (components/next/TradeDock). The grid and its left column are
  // `display: contents` on a phone so `order` can arrange the cards; from lg up the page is the two-column layout.
  return (
    <ArtistTabsProvider>
    <div className={`flex flex-col gap-5 lg:gap-6 ${user ? '' : 'pb-20'} lg:pb-0`}>
      <nav aria-label="Artist navigation" className="flex items-center justify-between gap-3 flex-wrap text-[13px]">
        <Link href="/next" className="flex items-center gap-1.5 w-fit" style={{ color: 'var(--text-faint)' }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M15 18 9 12l6-6" /></svg>
          Back to Discover
        </Link>
        {(prevArtist || nextArtist) && (
          <div className="hidden sm:flex items-center gap-3">
            {prevArtist && (
              <Link href={`/next/artists/${prevArtist.id}`} rel="prev" className="next-btn-ghost px-3 py-1.5 rounded-lg max-w-[180px] truncate">
                ← <span className="sr-only">Previous artist: </span>{prevArtist.name}
              </Link>
            )}
            {nextArtist && (
              <Link href={`/next/artists/${nextArtist.id}`} rel="next" className="next-btn-ghost px-3 py-1.5 rounded-lg max-w-[180px] truncate">
                <span className="sr-only">Next artist: </span>{nextArtist.name} →
              </Link>
            )}
          </div>
        )}
      </nav>

      <div className="hidden lg:block">
        <VideoBanner artistId={artist.id} name={artist.name} videoId={artist.featured_video_id} photoUrl={artist.photo_url} />
      </div>

      {/* ---------- profile header: photo + counts, name, bio, buttons (same shape as a player's profile) ---------- */}
      <FollowStateProvider initialFollowers={ownerFollows.followers}>
      <header className="flex flex-col gap-3.5">
        {/* On a computer the photo overlaps the bottom of the video banner, like a cover photo. */}
        <div className="flex items-center lg:items-end gap-5 sm:gap-8">
          <div className="relative shrink-0 lg:-mt-20 lg:ml-6 z-[1]" data-testid="artist-photo-play">
            <div className="rounded-full p-[3px]" style={{ background: verifiedArtist ? 'linear-gradient(135deg, var(--ember), var(--gold))' : 'var(--border-soft)' }}>
              <div className="rounded-full p-[3px]" style={{ background: 'var(--bg)' }}>
                <ArtistAvatar name={artist.name} photoUrl={getArtistAvatarUrl(artist)} size="xl" />
              </div>
            </div>
            <span className="absolute right-0 bottom-0 lg:hidden">
              <YouTubePreviewButton artistId={artist.id} artistName={artist.name} videoId={artist.featured_video_id} variant="icon" />
            </span>
          </div>
          <div className={`flex-1 grid ${verifiedArtist && ownerId != null ? 'grid-cols-3' : 'grid-cols-2'} gap-2 max-w-[420px]`}>
            <div className="flex flex-col items-center gap-1" data-testid="backer-count">
              <span className="num font-bold text-[17px] leading-none">{currentBackerCount.toLocaleString()}</span>
              <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>{currentBackerCount === 1 ? 'Backer' : 'Backers'}</span>
            </div>
            {verifiedArtist && ownerId != null && (
              <div className="flex flex-col items-center gap-1" data-testid="artist-followers">
                <FollowerCount />
                <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>{ownerFollows.followers === 1 ? 'Follower' : 'Followers'}</span>
              </div>
            )}
            <div className="flex flex-col items-center gap-1" data-testid="watch-count">
              <span className="num font-bold text-[17px] leading-none">{watchCount.toLocaleString()}</span>
              <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>Watching</span>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <h1 className="font-display font-bold text-[24px] leading-tight lg:text-[32px] m-0 tracking-[-0.01em] flex items-center gap-2 flex-wrap">
            {artist.name}
            {verifiedArtist && (
              <span data-testid="verified-artist" title="Verified artist: this page is run by the artist" className="inline-flex items-center gap-1 text-[11.5px] font-semibold rounded-full tracking-normal"
                style={{ padding: '3px 9px 3px 6px', border: '1px solid var(--ember-line)', background: 'var(--ember-dim)', color: 'var(--ember)' }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2 14.6 4.6 18.2 4.2 18.8 7.8 22 9.6 20.4 12.9 22 16.2 18.8 18 18.2 21.6 14.6 21.2 12 23.8 9.4 21.2 5.8 21.6 5.2 18 2 16.2 3.6 12.9 2 9.6 5.2 7.8 5.8 4.2 9.4 4.6Z" /><path d="m8 12.5 2.8 2.8L16.5 9.6" fill="none" stroke="var(--bg)" strokeWidth={2.4} /></svg>
                Verified artist
              </span>
            )}
          </h1>
          <p className="m-0 text-[13px]" style={{ color: 'var(--text-faint)' }}>
            {genreHub ? (
              <Link href={`/next/genres/${genreHub.slug}`} className="underline-offset-2 hover:underline">{artist.genre}</Link>
            ) : artist.genre}
            {artist.genre && artist.location ? ' · ' : ''}{artist.location}
          </p>
          {artist.bio && <p className="m-0 text-[14.5px] leading-relaxed max-w-[60ch]" data-testid="artist-bio">{artist.bio}</p>}
          {!delisted && foundingSpotsLeft(earlyBackerCount) > 0 && (
            <p className="m-0 mt-0.5 text-[13px] font-semibold" style={{ color: 'var(--gold)' }} data-testid="founding-spots-left">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="inline-block align-[-1px] mr-1.5"><path d="m12 2 2.9 6.3 6.9.8-5 4.9 1.3 6.9L12 17.7l-6.1 3.2 1.3-6.9-5-4.9 6.9-.8Z" /></svg>
              {foundingSpotsLeft(earlyBackerCount)} of {FOUNDING_EDITION_SPOTS} Founding Edition spots left
              <span className="font-normal" style={{ color: 'var(--text-faint)' }}>{' · '}the first {FOUNDING_EDITION_SPOTS} backers get a numbered card</span>
            </p>
          )}
          {earlyBackerCount > 0 && (
            <p className="m-0 text-[12.5px] flex items-center gap-1.5" style={{ color: 'var(--text-faint)' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--gold)" strokeWidth={2}><path d="M8 21h8M12 17v4M17 5V3H7v2M17 5a5 5 0 0 1-5 5 5 5 0 0 1-5-5M17 5h2a2 2 0 0 1-2 4M7 5H5a2 2 0 0 0 2 4" /></svg>
              {earlyBackerCount} {earlyBackerCount === 1 ? 'player has' : 'players have'} backed this artist
            </p>
          )}
        </div>

        <div className="flex items-stretch gap-2 max-w-[560px]">
          {verifiedArtist && ownerId != null && !isOwner && !blockedWithOwner && (
            <FollowButton profileId={ownerId} initialFollowing={viewerFollowsOwner} initialFollowers={ownerFollows.followers} signedIn={!!user} wide />
          )}
          <WatchButton artistId={artist.id} initialWatching={watching} variant="labeled" />
          <div className="flex-1 flex flex-col">
            <ShareLinkButton url={`${appBaseUrl()}/next/artists/${artist.id}`} title={`${artist.name} on NEXT`} label="Share" testId="share-artist"
              className="w-full h-full next-btn-ghost px-4 py-2 rounded-[10px] text-[13.5px] font-semibold" />
          </div>
        </div>
        {isOwner && <ArtistOwnerBar artistId={id} artistName={artist.name} />}
      </header>
      </FollowStateProvider>

      {/* ---------- the stock: price and score (on a phone; the trade panel shows them on a computer) ---------- */}
      <div className="flex flex-col gap-2.5">
        <div className="lg:hidden flex items-end justify-between gap-3 pt-3" style={{ borderTop: '1px solid var(--border-soft)' }} data-testid="phone-price">
          <div>
            <div className="num font-semibold text-[34px] leading-none tracking-[-0.02em]">{formatCents(priceCents)}</div>
            <div className="num text-[13px] mt-1.5" style={{ color: toneColor(pctTone(allTimeChangePct)) }}>
              {formatPct(allTimeChangePct)} all time <span style={{ color: 'var(--text-faint)' }}>·</span>{' '}
              <span style={{ color: toneColor(pctTone(todayChangePct)) }}>{formatPct(todayChangePct)} today</span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] tracking-[0.08em]" style={{ color: 'var(--text-faint)' }}>NEXT SCORE</div>
            <div className="num font-bold text-[30px] leading-none mt-1">{score.toFixed(0)}</div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="hidden lg:flex items-center gap-1.5 px-3 py-[5px] rounded-lg border" style={{ background: 'var(--surface-2)', borderColor: 'var(--border-soft)' }}>
            <span className="text-[11px] font-mono" style={{ color: 'var(--text-faint)' }}>SCORE</span>
            <span className="num text-[15px] font-bold">{score.toFixed(0)}</span>
            <InfoTip
              label="NEXT Score"
              text="Our Scouts' own read on this artist's momentum — growth, engagement, and buzz, boiled into one number. Compare it to NEXT Price below to see if the market agrees."
            />
          </div>
          {(rawArtist.score_source === 'data_draft' || rawArtist.score_source === 'artist_signup') && (
            <div className="px-3 py-[5px] rounded-lg border text-[12px]" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }} data-testid="score-pending">
              {rawArtist.score_source === 'artist_signup' ? 'New on NEXT · Scout review pending' : 'Score from public data · Scout review pending'}
            </div>
          )}
          {sentiment.tone !== 'fair' && (
            <div
              className="flex items-center gap-1.5 px-3 py-[5px] rounded-lg border text-[12.5px] font-semibold"
              style={
                sentiment.tone === 'undervalued'
                  ? { background: 'var(--ember-dim)', borderColor: 'var(--ember-line)', color: 'var(--ember)' }
                  : { background: 'var(--down-dim)', borderColor: 'var(--down)', color: 'var(--down)' }
              }
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" /></svg>
              {sentiment.tone === 'undervalued' ? `Scouts rate +${Math.round(sentiment.diff)} vs. market` : `Market +${Math.round(Math.abs(sentiment.diff))} vs. Scouts`}
            </div>
          )}
          <div
            className="hidden lg:flex items-center gap-1 px-3 py-[5px] rounded-lg text-[12.5px] font-semibold num"
            style={{ color: toneColor(pctTone(todayChangePct)) }}
          >
            {pctTone(todayChangePct) !== 'flat' && (
              <svg width="9" height="9" viewBox="0 0 24 24" fill={toneColor(pctTone(todayChangePct))}>
                {todayChangePct > 0 ? <path d="M12 4 20 16H4Z" /> : <path d="M12 20 4 8h16Z" />}
              </svg>
            )}
            {formatPct(todayChangePct)} today
          </div>
        </div>
      </div>

      <ArtistTabPanel tab="overview" first>

      <SpotifyPreview artistUrl={artist.spotify_url} />
      </ArtistTabPanel>

      <ArtistTabPanel tab="more" first>
      {claimState ? (
        <ClaimArtistPanel artistId={id} artistName={artist.name} initialState={claimState} />
      ) : rawArtist.claimed_by_user_id == null && !user ? (
        <p className="m-0 text-[13px]" style={{ color: 'var(--text-faint)' }}>
          Are you {artist.name}?{' '}
          <Link href={`/signup?next=${encodeURIComponent(`/next/artists/${id}`)}`} className="underline">Sign up to claim this profile</Link>{' '}
          and post updates to your fans.
        </p>
      ) : null}
      </ArtistTabPanel>

      <ArtistTabPanel tab="overview">
      {signalCopy && (
        <div
          className="flex items-center gap-3.5 px-5 py-4 rounded-2xl border"
          style={
            sentiment.tone === 'undervalued'
              ? { background: 'var(--ember-dim)', borderColor: 'var(--ember-line)' }
              : { background: 'var(--down-dim)', borderColor: 'var(--down)' }
          }
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={sentiment.tone === 'undervalued' ? 'var(--ember)' : 'var(--down)'} strokeWidth={2} className="shrink-0"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" /></svg>
          <p className="m-0 text-[13.5px] leading-relaxed" style={{ color: 'oklch(90% 0.04 40)' }}>{signalCopy}</p>
        </div>
      )}

      {foundingRecord && (
        <div
          className="flex flex-wrap sm:flex-nowrap items-center gap-4 px-[18px] sm:px-[22px] py-[18px] rounded-2xl border"
          style={{ background: 'linear-gradient(120deg, var(--gold-dim), transparent 70%), var(--surface)', borderColor: 'var(--gold-line)' }}
        >
          <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'var(--gold-dim)', border: '1px solid var(--gold-line)' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--gold)" strokeWidth={2}><path d="M8 21h8M12 17v4M17 5V3H7v2M17 5a5 5 0 0 1-5 5 5 5 0 0 1-5-5M17 5h2a2 2 0 0 1-2 4M7 5H5a2 2 0 0 0 2 4" /></svg>
          </div>
          <div className="flex-1 min-w-0">
            <p className="m-0 font-display font-bold text-[14.5px]" style={{ color: 'var(--gold)' }}>Founding Believer</p>
            <p className="mt-[3px] mb-0 text-[13px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              You backed {artist.name} on {new Date(foundingRecord.purchased_at).toLocaleDateString()}. You were backer{' '}
              <strong style={{ color: 'var(--text)' }}>#{foundingRecord.discovery_rank}</strong>. This stays true even if you sell.
            </p>
            <p className="mt-1.5 mb-0 text-xs" style={{ color: 'var(--text-faint)' }}>
              Score <span className="num">{foundingRecord.next_score.toFixed(0)}</span> then → <span className="num">{score.toFixed(0)}</span> now
              {' · '}
              Price <span className="num">{formatCents(foundingRecord.next_price_cents)}</span> then → <span className="num">{formatCents(priceCents)}</span> now
            </p>
          </div>
          <Link
            href={`/next/artists/${id}/founding-believer`}
            className="next-btn-primary text-xs px-3.5 py-2 rounded-lg shrink-0 whitespace-nowrap ml-[60px] sm:ml-0"
            style={{ background: 'var(--gold)', color: 'oklch(15% 0.02 90)' }}
          >
            View receipt
          </Link>
        </div>
      )}
      </ArtistTabPanel>

      <div className="contents lg:grid lg:grid-cols-[2fr_1fr] gap-6 items-start">
        <div className="contents lg:flex lg:flex-col gap-5">
          <div className="next-card p-4 sm:p-6 order-1 lg:order-none">
            <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
              <div className="text-xs uppercase tracking-[0.06em] font-mono flex items-center gap-1.5" style={{ color: 'var(--text-faint)' }}>
                NEXT Price
                <InfoTip label="NEXT Price" text="What the market currently pays for this artist — everyone else's trades, not our own model. When it disagrees with NEXT Score, that's the signal." />
              </div>
              <LiveMarket artistId={id} initialFingerprint={pulse.fingerprint} intervalMs={pollMs} initiallyHalted={pulse.artist?.halted ?? false} />
            </div>
            {tape.length === 0 ? (
              <PriceChart points={priceHistory.map((p) => ({ recorded_at: p.recorded_at, value: p.price_cents }))} format="cents" />
            ) : (
              <PriceCandles artistId={id} version={pulse.fingerprint} />
            )}
          </div>

          <ArtistTabList withPosts={verifiedArtist && !blockedWithOwner} />

          {verifiedArtist && owner && !blockedWithOwner && (
            <ArtistTabPanel tab="posts" first>
            <div className="next-card p-5 sm:p-6" data-testid="artist-posts">
              <ProfileFeed posts={ownerPosts} authorName={artist.name} authorAvatar={getArtistAvatarUrl(artist) ?? owner.avatar_url ?? null} viewerId={user?.id ?? null}
                isOwner={isOwner} isStaff={user?.role === 'internal' || user?.role === 'admin'} />
            </div>
            </ArtistTabPanel>
          )}

          <ArtistTabPanel tab="score" first>
          <div className="next-card p-5 sm:p-6">
            <div className="text-xs uppercase tracking-[0.06em] font-mono mb-1.5" style={{ color: 'var(--text-faint)' }}>NEXT Score</div>
            {rawArtist.score_source === 'artist_signup' && (
              <p className="m-0 mb-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                {artist.name} joined NEXT themselves. Every rating starts at a neutral 5 until one of our Scouts listens and rates them;
                when they do, this note goes away.
              </p>
            )}
            {rawArtist.score_source === 'data_draft' && (
              <p className="m-0 mb-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                For now this Score is a starting point read from the artist&apos;s public YouTube numbers (growth, likes and comments, views,
                audience size). A Scout hasn&apos;t listened and rated them yet; when they do, this note goes away.
              </p>
            )}
            <PriceChart
              points={scoreHistory.map((s) => ({ recorded_at: s.recorded_at, value: s.breakout_score }))}
              format="number"
              color="var(--ember)"
            />
            <div className="mt-5 pt-5" style={{ borderTop: '1px solid var(--border-soft)' }}>
              <ScoreExplainer ratings={rawArtist} rationale={rawArtist.score_rationale} scoredAt={rawArtist.scored_at} changes={scoreChanges} />
            </div>
          </div>
          </ArtistTabPanel>

          <ArtistTabPanel tab="overview">
          <div className="next-card p-5 sm:p-6">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-[18px]">
              <h2 className="font-display font-bold text-[17px] m-0">Activity on NEXT</h2>
              <span className="text-[11.5px]" style={{ color: 'var(--text-faint)' }}>Players on NEXT, right now</span>
            </div>
            {/* First-party — computed live from NEXT's own trading/watch
                activity, not an external platform's numbers. */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
              <div>
                <div className="text-xs mb-1" style={{ color: 'var(--text-faint)' }}>Backers</div>
                <div className="num text-[19px] font-bold">{currentBackerCount.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs mb-1" style={{ color: 'var(--text-faint)' }}>Watching</div>
                <div className="num text-[19px] font-bold">{watchCount.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs mb-1" style={{ color: 'var(--text-faint)' }}>24h volume</div>
                <div className="num text-[19px] font-bold">{formatCents(volumeCents24h)}</div>
              </div>
              <div>
                <div className="text-xs mb-1" style={{ color: 'var(--text-faint)' }}>New backers (24h)</div>
                <div className="num text-[19px] font-bold" style={{ color: recentBackerCount24h > 0 ? 'var(--up)' : undefined }}>
                  {recentBackerCount24h > 0 ? '+' : ''}{recentBackerCount24h.toLocaleString()}
                </div>
              </div>
            </div>
            {links.length > 0 && (
              <div className="flex gap-2.5 flex-wrap mt-5 pt-5" style={{ borderTop: '1px solid var(--border-soft)' }}>
                {links.map((l) => (
                  <a
                    key={l.label}
                    href={l.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px]"
                    style={{ border: '1px solid var(--border-soft)', color: 'var(--text-muted)' }}
                  >
                    {l.label}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Verified Momentum — the third signal, alongside the Scout's
              Score and the game's Price. There is no licensed source of
              verified streaming/social growth yet, so say so instead of
              showing nothing (or something that isn't verified). */}
          <section aria-labelledby="verified-momentum" className="next-card p-5 sm:p-6 flex flex-col gap-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 id="verified-momentum" className="font-display font-bold text-[17px] m-0">Verified Momentum</h2>
              <span className="text-[11.5px] px-2.5 py-1 rounded-full border" style={{ color: 'var(--text-faint)', borderColor: 'var(--border-soft)' }}>Not available yet</span>
            </div>
            <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              NEXT doesn&apos;t yet have a licensed source of verified real-world growth — streams, listeners or followers over time —
              so none is shown here. When it does, this will show the numbers with their source and the date they were last updated.
              The Score above is a Scout&apos;s rating, and the Price comes from players trading virtual credits.
            </p>
          </section>
          </ArtistTabPanel>

          <ArtistTabPanel tab="trades" first>
          <TradeTape trades={tape} />
          </ArtistTabPanel>
        </div>

        {!user ? (
          <div className="order-1 lg:contents"><GuestBackPanel artistId={id} artistName={artist.name} priceCents={priceCents} /></div>
        ) : tradeBlocked && !(holding && holding.shares > 0) ? (
          <section id="trade-panel" className="next-card p-6 flex flex-col gap-2 self-start order-1 lg:order-none" data-testid="no-trade-panel">
            <h2 className="font-display font-bold text-[18px] m-0">{isOwner ? 'Your stock' : tradeBlocked.startsWith('Choose') ? 'Choose your account type' : 'Your account doesn’t trade'}</h2>
            <p className="text-sm m-0" style={{ color: 'var(--text-muted)' }}>{tradeBlocked}</p>
          </section>
        ) : (
        <TradeDock artistName={artist.name} priceCents={priceCents} canBuy={!tradeBlocked && !delisted} canSell={Boolean(holding && holding.shares > 0)}>
        <TradePanel
          artistId={id}
          artistName={artist.name}
          priceCents={priceCents}
          ownedShares={holding?.shares ?? 0}
          costBasisCents={holding?.cost_basis_cents ?? 0}
          creditsCents={user.next_credits_cents}
          volumeCents24h={volumeCents24h}
          recentBackerCount24h={recentBackerCount24h}
          feedReferralEventId={feedReferralEventId}
          depthCents={rawArtist.next_depth_cents}
          reserveCents={rawArtist.next_reserve_cents}
          halted={Boolean(rawArtist.next_trading_halted_at)}
          delisted={delisted}
          sellOnlyNote={tradeBlocked ?? undefined}
        />
        </TradeDock>
        )}
      </div>

      <ArtistTabPanel tab="more">
      <details className="next-card px-5 py-4 text-sm">
        <summary className="cursor-pointer" style={{ color: 'var(--text-faint)' }}>Report a problem with this profile</summary>
        <div className="mt-4">
          {user ? (
            claimState === 'owned_by_me' ? (
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>
                This is your profile — use your <Link href={`/next/my-artist/${id}`} className="underline">artist dashboard</Link> for corrections, rating reviews or removal.
              </p>
            ) : (
              <ArtistRequestForm
                artistId={id}
                idPrefix="public-request"
                kinds={PUBLIC_KINDS.map((k) => ({
                  value: k,
                  label: REQUEST_KIND_LABELS[k],
                  hint: k === 'correction'
                    ? 'Something here is factually wrong (name, genre, links, photo).'
                    : k === 'impersonation'
                    ? 'This profile, photo or link pretends to be someone it isn’t.'
                    : 'Someone who isn’t this artist has claimed the profile. If you are the artist, say how we can verify you.',
                }))}
              />
            )
          ) : (
            <p className="m-0" style={{ color: 'var(--text-muted)' }}>
              <Link href={`/login?next=${encodeURIComponent(`/next/artists/${id}`)}`} className="underline">Log in</Link> to report a problem, so we can follow up with you.
            </p>
          )}
        </div>
      </details>
      </ArtistTabPanel>

      {!user && <MobileTradeBar artistId={id} artistName={artist.name} priceCents={priceCents} changePct={todayChangePct} />}
    </div>
    </ArtistTabsProvider>
  );
}
