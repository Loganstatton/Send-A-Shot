import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { isListedOnNext } from '@/lib/next-listing';
import type { Metadata } from 'next';
import { getArtistsClaimedByUser, getFoundingBelieverRecordsForUser, getPublicTakesForUser, getScoutProfile, getUserTakePostsForUser } from '@/lib/db';
import { getApprovedProfileAnswers } from '@/lib/account-types';
import RoleProfile from '@/components/next/RoleProfile';
import ProfileFeed, { FollowButton, FollowStateProvider, FollowerCount } from '@/components/next/ProfileFeed';
import ProfileTabs, { type ProfileTab } from '@/components/next/ProfileTabs';
import ShareLinkButton from '@/components/next/ShareLinkButton';
import { appBaseUrl } from '@/lib/artist-promo';
import { countProfilePosts, getFollowCounts, getProfilePosts, hasBlocked, hasSocialProfile, isFollowing } from '@/lib/profile-social';
import ProfileEditor from '@/components/next/ProfileEditor';
import ProfileMenu from '@/components/next/ProfileMenu';
import { ACCOUNT_TYPE_LABELS } from '@/lib/types';
import { getSessionUser } from '@/lib/auth';
import { EARLY_DISCOVERY_RANK_THRESHOLD } from '@/lib/scout-score';
import { formatCents, formatPct, signTone } from '@/lib/format';
import { DiscoveryCandidateStatus } from '@/lib/types';
import ArtistAvatar from '@/components/ArtistAvatar';
import NextStatTile from '@/components/next/NextStatTile';
import MyTakesList from '@/components/next/MyTakesList';
import { FLAT_BAND_PCT, getTrackRecord } from '@/lib/track-record';
import { getReputation } from '@/lib/reputation';

const DISCOVERY_STATUS_LABELS: Record<DiscoveryCandidateStatus, string> = {
  new: 'Awaiting review',
  watching: 'Being watched',
  approved: 'On the roster',
  passed: "Didn't make the roster",
};

export async function generateMetadata(props: { params: Promise<{ userId: string }> }): Promise<Metadata> {
  const params = await props.params;
  const profile = await getScoutProfile(Number(params.userId));
  return { title: profile ? `${profile.user.name} on NEXT` : 'Profile' };
}

export const dynamic = 'force-dynamic';

// Public — anyone, signed in or not, can view anyone's profile, same as a leaderboard is meant to be seen by everyone. Only
// what's already public-safe is shown: name, Trader Score, portfolio return,
// rank, and the Founding Believer trophy case. No email, no credits balance
// beyond the return %.
export default async function ScoutProfilePage(props: { params: Promise<{ userId: string }> }) {
  const params = await props.params;
  const userId = Number(params.userId);
  if (!Number.isInteger(userId)) notFound();
  const profile = await getScoutProfile(userId);
  if (!profile) notFound();

  const viewer = await getSessionUser();
  const isOwnProfile = viewer?.id === userId;
  const founded = await getFoundingBelieverRecordsForUser(userId);
  const track = await getTrackRecord(userId);
  const reputation = await getReputation(userId);
  // "View own posts" — a normal-user Feed control from the spec — lives
  // here rather than a new page, same reasoning as the Founding Believer
  // trophy case above: this profile already is the "my own stuff" view.
  const myTakes = isOwnProfile ? await getUserTakePostsForUser(userId) : [];
  // Artists and Scouts (lib/account-types.ts) don't trade, so their profile shows who they are instead of a portfolio.
  const nonTrader = profile.accountType === 'artist' || profile.accountType === 'scout';
  const roleProfile = nonTrader && profile.accountStatus === 'approved' ? await getApprovedProfileAnswers(userId) : undefined;
  const claimedArtists = profile.accountType === 'artist' && profile.accountStatus === 'approved' ? await getArtistsClaimedByUser(userId) : [];
  // An approved Artist's profile and their NEXT stock are one page (app/next/artists/[id]): posts, follows and the
  // price together, so there's one link to share. An Artist with no listing (or more than one) keeps this page.
  const listed = claimedArtists.filter(isListedOnNext);
  if (listed.length === 1) redirect(`/next/artists/${listed[0].id}`);
  // Every player's profile is social (lib/profile-social.ts): photo, bio, posts, likes, comments, follows — a Trader's,
  // or an approved Artist's or Scout's. A block either way hides the posts and the follow button.
  const social = hasSocialProfile({ account_type: profile.accountType ?? undefined, account_status: profile.accountStatus ?? undefined });
  const [viewerBlocked, blockedByOwner] = viewer && !isOwnProfile
    ? await Promise.all([hasBlocked(viewer.id, userId), hasBlocked(userId, viewer.id)])
    : [false, false];
  const restricted = viewerBlocked || blockedByOwner;
  const publicTakes = !isOwnProfile && !restricted ? await getPublicTakesForUser(userId) : [];
  const [posts, follows, viewerFollows, postCount] = social && !restricted
    ? await Promise.all([getProfilePosts(userId, viewer?.id ?? null), getFollowCounts(userId), viewer && !isOwnProfile ? isFollowing(viewer.id, userId) : Promise.resolve(false), countProfilePosts(userId)])
    : [[], { followers: 0, following: 0 }, false, 0];

  const discoveriesBlock = profile.accountType === 'artist' ? null : (
      <div className="flex flex-col gap-3">
        <h2 className="font-display font-bold text-lg m-0 flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ember)" strokeWidth={2}><path d="M11 2a9 9 0 1 0 9 9" /><path d="M11 2v9h9" /></svg>
          Discoveries
        </h2>
        {profile.discoveries.length === 0 && (
          <div className="next-card text-center py-10">
            <p className="m-0" style={{ color: 'var(--text-muted)' }}>
              {isOwnProfile ? "You haven't submitted an artist yet." : `${profile.user.name} hasn't submitted an artist yet.`}
            </p>
            {isOwnProfile && <Link href="/next/submit-artist" className="next-btn-primary mt-4 inline-flex px-5 py-2.5 rounded-[10px] text-sm">Submit an artist</Link>}
          </div>
        )}
        {profile.discoveries.map((d) => (
          <div key={d.candidateId} className="next-card flex items-center gap-4 px-5 py-4">
            <ArtistAvatar name={d.artistName} />
            <div className="min-w-0 flex-1">
              <div className="font-display font-semibold truncate">{d.artistName}</div>
              <div className="text-sm" style={{ color: 'var(--text-faint)' }}>
                Submitted {new Date(d.discoveredAt).toLocaleDateString()}
                {' · '}
                {DISCOVERY_STATUS_LABELS[d.status]}
              </div>
            </div>
            {d.breakout && (
              <span
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold shrink-0"
                style={{ background: 'var(--ember-dim)', borderColor: 'var(--ember-line)', color: 'var(--ember)' }}
              >
                🚀 Breakout
              </span>
            )}
          </div>
        ))}
      </div>
  );

  const isStaffViewer = viewer?.role === 'internal' || viewer?.role === 'admin';
  const firstName = profile.user.name.split(' ')[0];
  const showTypeBadge = !!profile.accountType && (profile.accountType === 'trader' || profile.accountStatus === 'approved');
  const chips: { key: string; label: string; tone: 'plain' | 'ember' | 'gold'; title?: string }[] = [
    ...profile.badges.map((b) => ({ key: `b-${b.key}`, label: b.label, tone: 'gold' as const, title: b.description })),
    ...profile.favoriteGenres.map((g) => ({ key: `g-${g.genre}`, label: g.genre, tone: 'plain' as const })),
    ...profile.discoveryGenres.map((g) => ({ key: `d-${g.genre}`, label: `Finds ${g.genre}`, tone: 'ember' as const })),
  ];
  const chipStyle = (tone: 'plain' | 'ember' | 'gold'): React.CSSProperties =>
    tone === 'gold' ? { border: '1px solid var(--gold-line)', background: 'var(--gold-dim)', color: 'var(--gold)' }
      : tone === 'ember' ? { border: '1px solid var(--ember-line)', background: 'var(--ember-dim)', color: 'var(--ember)' }
      : { border: '1px solid var(--border-soft)', background: 'var(--surface-2)', color: 'var(--text-muted)' };
  const countBox = (value: React.ReactNode, label: string, testId?: string) => (
    <div className="flex flex-col items-center gap-1 min-w-0" data-testid={testId}>
      {value}
      <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>{label}</span>
    </div>
  );
  const trophy = (size: number, stroke = 'var(--gold)') => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={2} aria-hidden="true"><path d="M8 21h8M12 17v4M17 5V3H7v2M17 5a5 5 0 0 1-5 5 5 5 0 0 1-5-5M17 5h2a2 2 0 0 1-2 4M7 5H5a2 2 0 0 0 2 4" /></svg>
  );

  // ---------- tab contents ----------
  const postsPanel = social && !restricted ? (
    <ProfileFeed posts={posts} authorName={profile.user.name} authorAvatar={profile.user.avatar_url ?? null} viewerId={viewer?.id ?? null}
      isOwner={isOwnProfile} isStaff={isStaffViewer} inTab />
  ) : null;

  const takesPanel = isOwnProfile ? (
    myTakes.length === 0 ? (
      <div className="next-card text-center py-10">
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>You haven&apos;t shared a take yet.</p>
        <Link href="/next/feed" className="next-btn-primary mt-4 inline-flex px-5 py-2.5 rounded-[10px] text-sm">Go to Feed</Link>
      </div>
    ) : (
      <MyTakesList initial={myTakes.map((t) => ({ id: t.id, body: t.body, artistId: t.artist_id, artistName: t.artist_name, createdAt: t.created_at }))} />
    )
  ) : publicTakes.length > 0 ? (
    <div className="flex flex-col gap-3" data-testid="profile-takes">
      {publicTakes.map((t) => (
        <Link key={t.id} href={`/next/artists/${t.artist_id}`} className="next-card next-card-hover px-5 py-4 flex flex-col gap-1">
          <span className="text-xs" style={{ color: 'var(--text-faint)' }}>On {t.artist_name} · {new Date(t.created_at).toLocaleDateString()}</span>
          <span className="text-[14px] leading-relaxed whitespace-pre-wrap">{t.body}</span>
        </Link>
      ))}
    </div>
  ) : (
    <div className="next-card text-center py-10"><p className="m-0" style={{ color: 'var(--text-muted)' }}>{firstName} hasn&apos;t shared a take yet.</p></div>
  );

  const foundingPanel = (
    <div className="flex flex-col gap-3">
      {founded.length === 0 && (
        <div className="next-card text-center py-10">
          <p className="m-0" style={{ color: 'var(--text-muted)' }}>
            {isOwnProfile ? "You haven't backed anyone yet." : `${profile.user.name} hasn't backed anyone yet.`}
          </p>
          {isOwnProfile && <Link href="/next" className="next-btn-primary mt-4 inline-flex px-5 py-2.5 rounded-[10px] text-sm">Browse NEXT</Link>}
        </div>
      )}
      {founded.map((f) => (
        <Link key={f.id} id={`founding-${f.artist_id}`}
          href={isOwnProfile ? `/next/artists/${f.artist_id}/founding-believer` : `/next/proof/${f.id}`}
          className="next-card next-card-hover flex items-center gap-4 px-4 sm:px-5 py-4 scroll-mt-24">
          <ArtistAvatar name={f.artist_name} photoUrl={f.artist_photo_url} />
          <div className="min-w-0 flex-1">
            <div className="font-display font-semibold truncate">{f.artist_name}</div>
            <div className="text-sm" style={{ color: 'var(--text-faint)' }}>
              Backed {new Date(f.purchased_at).toLocaleDateString()}
              {track.byRecord[f.id] && (
                <>
                  {' · '}
                  <span className="num" style={{ color: track.byRecord[f.id].changePct > FLAT_BAND_PCT ? 'var(--up)' : track.byRecord[f.id].changePct < -FLAT_BAND_PCT ? 'var(--down)' : undefined }}>
                    {track.byRecord[f.id].changePct > 0 ? '+' : ''}{track.byRecord[f.id].changePct}%
                  </span>{' '}price since
                </>
              )}
              {f.followers_count != null && ` · ${f.followers_count.toLocaleString()} followers then`}
              {isOwnProfile && ' · View card →'}
            </div>
          </div>
          {f.discovery_rank <= EARLY_DISCOVERY_RANK_THRESHOLD && (
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold shrink-0"
              style={{ background: 'var(--gold-dim)', borderColor: 'var(--gold-line)', color: 'var(--gold)' }}>
              {trophy(11)}#{f.discovery_rank}
            </span>
          )}
        </Link>
      ))}
    </div>
  );

  const statsPanel = (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-px rounded-2xl overflow-hidden border" style={{ background: 'var(--border-soft)', borderColor: 'var(--border-soft)' }}>
        <NextStatTile label="Trader Score" value={profile.scoutScoreValue.toFixed(0)} />
        <NextStatTile label="Portfolio return" value={formatPct(profile.portfolio.totalReturnPct)} valueTone={signTone(profile.portfolio.totalReturnPct)} />
        <NextStatTile label="Artists backed" value={String(profile.artistsBackedCount)} />
        <NextStatTile label="Early discoveries" value={String(profile.earlyDiscoveriesCount)} />
        <NextStatTile label="Artists found" value={String(profile.approvedDiscoveriesCount)} />
      </div>
      {track.picks > 0 && (
        <div className="next-card p-5 flex flex-col gap-3">
          <p className="m-0 text-xs font-mono uppercase tracking-[0.08em]" style={{ color: 'var(--text-faint)' }}>Track record</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="m-0 num font-bold text-xl" style={{ color: reputation.reputation > 0 ? 'var(--ember)' : undefined }}>{reputation.reputation.toFixed(1)}</p>
              <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>
                <Link href="/next/leaderboard?board=talent" className="underline underline-offset-2">discovery reputation</Link> — credit for players who backed {isOwnProfile ? 'your' : 'their'} picks later
              </p>
            </div>
            <div>
              <p className="m-0 num font-bold text-xl">{track.upCount} of {track.picks}</p>
              <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>picks priced higher now than when {isOwnProfile ? 'you' : 'they'} backed them</p>
            </div>
            <div>
              <p className="m-0 num font-bold text-xl" style={{ color: (track.medianChangePct ?? 0) > FLAT_BAND_PCT ? 'var(--up)' : (track.medianChangePct ?? 0) < -FLAT_BAND_PCT ? 'var(--down)' : undefined }}>
                {track.medianChangePct != null && track.medianChangePct > 0 ? '+' : ''}{track.medianChangePct ?? 0}%
              </p>
              <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>typical (median) price change since backing</p>
            </div>
            <div>
              <p className="m-0 num font-bold text-xl">{track.laterBackers.toLocaleString()}</p>
              <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>{track.laterBackers === 1 ? 'person' : 'people'} backed {isOwnProfile ? 'your' : 'their'} picks afterwards</p>
            </div>
          </div>
          <p className="m-0 text-[11.5px]" style={{ color: 'var(--text-faint)' }}>
            Measured on NEXT only: the NEXT Price (set by players trading virtual credits) and NEXT backer counts since each first
            backing. It isn&apos;t a measure of an artist&apos;s real-world success.
          </p>
        </div>
      )}
      {profile.positions != null ? (
        <div className="flex flex-col gap-3">
          <h2 className="font-display font-bold text-lg m-0">Positions</h2>
          {profile.positions.length === 0 ? (
            <div className="next-card text-center py-8"><p className="m-0" style={{ color: 'var(--text-muted)' }}>No open positions right now.</p></div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {profile.positions.map((p) => {
                const up = p.unrealizedPnlCents >= 0;
                return (
                  <Link key={p.artist_id} href={`/next/artists/${p.artist_id}`} className="next-card next-card-hover flex items-center gap-4 px-4 sm:px-5 py-4">
                    <ArtistAvatar name={p.artist_name} photoUrl={p.artist_photo_url} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="font-display font-semibold truncate">{p.artist_name}</div>
                      <div className="num text-sm" style={{ color: 'var(--text-muted)' }}>{p.shares.toFixed(4)} shares</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="num font-semibold">{formatCents(p.marketValueCents)}</div>
                      <div className="num text-xs font-medium" style={{ color: up ? 'var(--up)' : 'var(--down)' }}>
                        {up ? '+' : ''}{formatCents(p.unrealizedPnlCents)} ({up ? '+' : ''}{p.unrealizedPct.toFixed(2)}%)
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      ) : isOwnProfile ? (
        <div className="next-card p-4 text-xs leading-relaxed flex items-center justify-between gap-3 flex-wrap" style={{ color: 'var(--text-faint)' }}>
          <span>Your current positions are private — only your rank, return %, and Founding Believer history show here.</span>
          <Link href="/settings" className="next-btn-ghost text-xs px-3 py-1.5 rounded-lg shrink-0">Change in Settings</Link>
        </div>
      ) : null}
      {discoveriesBlock}
      <p className="m-0 text-xs leading-relaxed" style={{ color: 'var(--text-faint)' }}>
        Trader Score starts at 50 and moves with all-time portfolio return (capped), a bonus for being among the first {EARLY_DISCOVERY_RANK_THRESHOLD} backers
        of an artist, and a bonus for artists found through Submit an Artist before they were on NEXT.
      </p>
    </div>
  );

  const tabs: ProfileTab[] = [];
  if (!restricted) {
    if (postsPanel) tabs.push({ id: 'posts', label: 'Posts', count: postCount, content: postsPanel });
    if (nonTrader) {
      tabs.push({ id: 'about', label: 'About', content: <RoleProfile kind={profile.accountType as 'artist' | 'scout'} pending={profile.accountStatus !== 'approved'} isOwnProfile={isOwnProfile} answers={roleProfile?.answers} artists={claimedArtists.map((a) => ({ id: a.id, name: a.name }))} /> });
      if (profile.accountType !== 'artist') tabs.push({ id: 'discoveries', label: 'Finds', count: profile.discoveries.length, content: discoveriesBlock });
    } else {
      tabs.push({ id: 'founding', label: 'Founding', count: founded.length, content: foundingPanel });
      tabs.push({ id: 'takes', label: 'Takes', count: isOwnProfile ? myTakes.length : publicTakes.length, content: takesPanel });
      tabs.push({ id: 'stats', label: 'Stats', content: statsPanel });
    }
  }

  return (
    <FollowStateProvider initialFollowers={follows.followers}>
    <div className="max-w-[760px] w-full mx-auto flex flex-col gap-5">
      {/* ---------- header: photo + counts, name, bio, buttons ---------- */}
      <header className="flex flex-col gap-4">
        <div className="flex items-center gap-5 sm:gap-8">
          <div className="rounded-full p-[3px] shrink-0" style={{ background: founded.length > 0 ? 'linear-gradient(135deg, var(--ember), var(--gold))' : 'var(--border-soft)' }}>
            <div className="rounded-full p-[3px]" style={{ background: 'var(--bg)' }}>
              <ArtistAvatar name={profile.user.name} photoUrl={profile.user.avatar_url} size="xl" />
            </div>
          </div>
          {social && !restricted ? (
            <div className="flex-1 grid grid-cols-3 gap-2">
              {countBox(<span className="num font-bold text-[17px] leading-none">{postCount.toLocaleString()}</span>, postCount === 1 ? 'Post' : 'Posts', 'post-count')}
              {countBox(<FollowerCount />, follows.followers === 1 ? 'Follower' : 'Followers')}
              {countBox(<span className="num font-bold text-[17px] leading-none" data-testid="following-count">{follows.following.toLocaleString()}</span>, 'Following')}
            </div>
          ) : (
            <div className="flex-1" />
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <h1 className="font-display font-bold text-[22px] sm:text-[26px] leading-tight m-0 tracking-[-0.01em] flex items-center gap-2 flex-wrap">
            {profile.user.name}
            {isOwnProfile && <span className="text-[12px] font-semibold rounded-full" style={{ padding: '2px 8px', border: '1px solid var(--border-soft)', color: 'var(--text-faint)' }}>You</span>}
          </h1>
          <p className="m-0 text-[13px] flex items-center gap-2 flex-wrap" style={{ color: 'var(--text-faint)' }}>
            {showTypeBadge && (
              <span data-testid="account-type-badge" className="text-[11px] font-semibold rounded-full" style={{ padding: '2px 9px', border: '1px solid var(--ember-line)', background: 'var(--ember-dim)', color: 'var(--ember)' }}>
                {ACCOUNT_TYPE_LABELS[profile.accountType!]}
              </span>
            )}
            {profile.rank != null && <span>Rank #{profile.rank} of {profile.totalScouts} Traders</span>}
            {!nonTrader && <span>· Trader Score <strong className="num" style={{ color: 'var(--text)' }}>{profile.scoutScoreValue.toFixed(0)}</strong></span>}
          </p>
          {profile.user.bio && !restricted && (
            <p className="m-0 text-[14.5px] leading-relaxed max-w-[52ch]" data-testid="profile-bio">{profile.user.bio}</p>
          )}
          {chips.length > 0 && !restricted && (
            <div className="flex items-center gap-1.5 mt-1 overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0 sm:flex-wrap" style={{ scrollbarWidth: 'none' }}>
              {chips.map((c) => (
                <span key={c.key} title={c.title} className="text-[11.5px] font-semibold rounded-full whitespace-nowrap shrink-0" style={{ padding: '3px 10px', ...chipStyle(c.tone) }}>{c.label}</span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-start gap-2">
          {isOwnProfile ? (
            <div className="flex-1 flex flex-col gap-2 [&>button]:w-full">
              <ProfileEditor name={profile.user.name} initialAvatar={profile.user.avatar_url ?? null} initialBio={profile.user.bio ?? null} />
            </div>
          ) : social && !restricted ? (
            <FollowButton profileId={userId} initialFollowing={viewerFollows} initialFollowers={follows.followers} signedIn={!!viewer} wide />
          ) : null}
          <div className="flex-1 flex flex-col gap-1">
            <ShareLinkButton url={`${appBaseUrl()}/next/profile/${userId}`} title={`${profile.user.name} on NEXT`} label="Share profile" testId="share-profile"
              className="w-full next-btn-ghost px-4 py-2 rounded-[10px] text-[13.5px] font-semibold" />
          </div>
          {!isOwnProfile && <ProfileMenu profileId={userId} name={profile.user.name} initiallyBlocked={viewerBlocked} signedIn={!!viewer} />}
        </div>
      </header>

      {/* ---------- highlights: Founding cards, like story highlights ---------- */}
      {!nonTrader && !restricted && founded.length > 0 && (
        <section aria-label="Founding cards" className="flex gap-4 overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0 pb-1" style={{ scrollbarWidth: 'none' }} data-testid="profile-highlights">
          {founded.slice(0, 12).map((f) => (
            <Link key={f.id} href={isOwnProfile ? `/next/artists/${f.artist_id}/founding-believer` : `/next/proof/${f.id}`} className="flex flex-col items-center gap-1.5 shrink-0 w-[68px]">
              <span className="relative rounded-full p-[2px]" style={{ background: f.discovery_rank <= EARLY_DISCOVERY_RANK_THRESHOLD ? 'linear-gradient(135deg, var(--gold), var(--ember))' : 'var(--border)' }}>
                <span className="block rounded-full p-[2px]" style={{ background: 'var(--bg)' }}>
                  <ArtistAvatar name={f.artist_name} photoUrl={f.artist_photo_url} />
                </span>
                {f.discovery_rank <= EARLY_DISCOVERY_RANK_THRESHOLD && (
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 num text-[10px] font-bold rounded-full px-1.5" style={{ background: 'var(--gold)', color: '#1a1208' }}>#{f.discovery_rank}</span>
                )}
              </span>
              <span className="text-[11.5px] truncate w-full text-center" style={{ color: 'var(--text-muted)' }}>{f.artist_name}</span>
            </Link>
          ))}
        </section>
      )}

      {restricted && (
        <div className="next-card p-5 text-sm" style={{ color: 'var(--text-muted)' }} data-testid="profile-restricted">
          {viewerBlocked
            ? <>You blocked {profile.user.name}. Their posts, comments and Takes are hidden from you. Unblock them from the ··· menu.</>
            : <>{profile.user.name}&apos;s posts aren&apos;t available.</>}
        </div>
      )}

      {tabs.length > 0 && <ProfileTabs tabs={tabs} />}
    </div>
    </FollowStateProvider>
  );
}
