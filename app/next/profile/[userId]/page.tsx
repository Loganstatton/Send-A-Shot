import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { isListedOnNext } from '@/lib/next-listing';
import type { Metadata } from 'next';
import { getArtistsClaimedByUser, getFoundingBelieverRecordsForUser, getPublicTakesForUser, getScoutProfile, getUserTakePostsForUser } from '@/lib/db';
import { getApprovedProfileAnswers } from '@/lib/account-types';
import RoleProfile from '@/components/next/RoleProfile';
import ProfileFeed, { FollowButton } from '@/components/next/ProfileFeed';
import { getFollowCounts, getProfilePosts, hasBlocked, hasSocialProfile, isFollowing } from '@/lib/profile-social';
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
  const [posts, follows, viewerFollows] = social && !restricted
    ? await Promise.all([getProfilePosts(userId, viewer?.id ?? null), getFollowCounts(userId), viewer && !isOwnProfile ? isFollowing(viewer.id, userId) : Promise.resolve(false)])
    : [[], { followers: 0, following: 0 }, false];

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-4">
        <ArtistAvatar name={profile.user.name} photoUrl={profile.user.avatar_url} size="lg" />
        <div>
          <h1 className="font-display font-bold text-[28px] m-0 tracking-[-0.01em]">
            {profile.user.name}{isOwnProfile ? ' (you)' : ''}
          </h1>
          <p className="mt-1 mb-0 text-sm flex items-center gap-2 flex-wrap" style={{ color: 'var(--text-faint)' }}>
            {profile.accountType && (profile.accountType === 'trader' || profile.accountStatus === 'approved') && (
              <span data-testid="account-type-badge" className="text-[11px] font-semibold rounded-full" style={{ padding: '2px 9px', border: '1px solid var(--ember-line)', background: 'var(--ember-dim)', color: 'var(--ember)' }}>
                {ACCOUNT_TYPE_LABELS[profile.accountType]}
              </span>
            )}
            {profile.rank != null && <span>Rank #{profile.rank} of {profile.totalScouts} Traders</span>}
          </p>
          {profile.user.bio && !restricted && (
            <p className="mt-2 mb-0 text-[14px] leading-relaxed max-w-[52ch]" style={{ color: 'var(--text-muted)' }} data-testid="profile-bio">{profile.user.bio}</p>
          )}
          {social && !restricted && isOwnProfile && (
            <p className="mt-2 mb-0 text-sm" style={{ color: 'var(--text-muted)' }} data-testid="follower-count">
              <strong className="num" style={{ color: 'var(--text)' }}>{follows.followers.toLocaleString()}</strong> {follows.followers === 1 ? 'follower' : 'followers'}
              {' · '}<strong className="num" style={{ color: 'var(--text)' }}>{follows.following.toLocaleString()}</strong> following
            </p>
          )}
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            {isOwnProfile
              ? <ProfileEditor name={profile.user.name} initialAvatar={profile.user.avatar_url ?? null} initialBio={profile.user.bio ?? null} />
              : social && !restricted && (<>
                  {/* someone else's profile: the follower count lives in the Follow button, so it updates as you follow */}
                  <FollowButton profileId={userId} initialFollowing={viewerFollows} initialFollowers={follows.followers} signedIn={!!viewer} />
                  <span className="text-sm" style={{ color: 'var(--text-muted)' }} data-testid="following-count"><strong className="num" style={{ color: 'var(--text)' }}>{follows.following.toLocaleString()}</strong> following</span>
                </>)}
            {!isOwnProfile && <ProfileMenu profileId={userId} name={profile.user.name} initiallyBlocked={viewerBlocked} signedIn={!!viewer} />}
          </div>
          {profile.favoriteGenres.length > 0 && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              {profile.favoriteGenres.map((g) => (
                <span key={g.genre} className="next-pill text-[11px]" style={{ padding: '3px 10px' }}>{g.genre}</span>
              ))}
            </div>
          )}
          {profile.discoveryGenres.length > 0 && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              <span className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Finds in:</span>
              {profile.discoveryGenres.map((g) => (
                <span
                  key={g.genre}
                  className="text-[11px] rounded-full"
                  style={{ padding: '3px 10px', border: '1px solid var(--ember-line)', background: 'var(--ember-dim)', color: 'var(--ember)' }}
                >
                  {g.genre}
                </span>
              ))}
            </div>
          )}
          {profile.badges.length > 0 && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              {profile.badges.map((b) => (
                <span
                  key={b.key}
                  title={b.description}
                  className="text-[11px] font-semibold rounded-full flex items-center gap-1"
                  style={{ padding: '3px 10px', border: '1px solid var(--gold-line)', background: 'var(--gold-dim)', color: 'var(--gold)' }}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--gold)" strokeWidth={2.5}><path d="m12 2 2.9 6.3 6.9.8-5 4.9 1.3 6.9L12 17.7l-6.1 3.2 1.3-6.9-5-4.9 6.9-.8Z" /></svg>
                  {b.label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {restricted && (
        <div className="next-card p-5 text-sm" style={{ color: 'var(--text-muted)' }} data-testid="profile-restricted">
          {viewerBlocked
            ? <>You blocked {profile.user.name}. Their posts, comments and Takes are hidden from you. Unblock them from the ··· menu.</>
            : <>{profile.user.name}&apos;s posts aren&apos;t available.</>}
        </div>
      )}
      {nonTrader && <RoleProfile kind={profile.accountType as 'artist' | 'scout'} pending={profile.accountStatus !== 'approved'} isOwnProfile={isOwnProfile} answers={roleProfile?.answers} artists={claimedArtists.map((a) => ({ id: a.id, name: a.name }))} />}
      {social && nonTrader && !restricted && (
        <ProfileFeed posts={posts} authorName={profile.user.name} authorAvatar={profile.user.avatar_url ?? null} viewerId={viewer?.id ?? null}
          isOwner={isOwnProfile} isStaff={viewer?.role === 'internal' || viewer?.role === 'admin'} />
      )}

      {!nonTrader && (<>
      <div
        className="grid grid-cols-2 sm:grid-cols-5 gap-px rounded-2xl overflow-hidden border"
        style={{ background: 'var(--border-soft)', borderColor: 'var(--border-soft)' }}
      >
        <NextStatTile label="Trader Score" value={profile.scoutScoreValue.toFixed(0)} />
        <NextStatTile
          label="Portfolio return"
          value={formatPct(profile.portfolio.totalReturnPct)}
          valueTone={signTone(profile.portfolio.totalReturnPct)}
        />
        <NextStatTile label="Artists backed" value={String(profile.artistsBackedCount)} />
        <NextStatTile label="Early discoveries" value={String(profile.earlyDiscoveriesCount)} />
        <NextStatTile label="Artists found" value={String(profile.approvedDiscoveriesCount)} />
      </div>

      <div className="next-card p-4 text-xs leading-relaxed" style={{ color: 'var(--text-faint)' }}>
        Trader Score starts at 50 and moves with all-time portfolio return (capped), a bonus for being among
        the first {EARLY_DISCOVERY_RANK_THRESHOLD} backers of an artist, and a bonus for artists you found
        yourself via Submit an Artist before they were ever on the roster — three separate skills, all
        counted.
      </div>

      {social && !restricted && (
        <ProfileFeed posts={posts} authorName={profile.user.name} authorAvatar={profile.user.avatar_url ?? null} viewerId={viewer?.id ?? null}
          isOwner={isOwnProfile} isStaff={viewer?.role === 'internal' || viewer?.role === 'admin'} />
      )}

      {profile.positions != null ? (
        <div className="flex flex-col gap-3">
          <h2 className="font-display font-bold text-lg m-0">Positions</h2>
          {profile.positions.length === 0 ? (
            <div className="next-card text-center py-8">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>No open positions right now.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {profile.positions.map((p) => {
                const up = p.unrealizedPnlCents >= 0;
                return (
                  <Link key={p.artist_id} href={`/next/artists/${p.artist_id}`} className="next-card next-card-hover flex items-center gap-4 px-5 py-4">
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

      <div className="flex flex-col gap-3">
        <h2 className="font-display font-bold text-lg m-0 flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--gold)" strokeWidth={2}><path d="M8 21h8M12 17v4M17 5V3H7v2M17 5a5 5 0 0 1-5 5 5 5 0 0 1-5-5M17 5h2a2 2 0 0 1-2 4M7 5H5a2 2 0 0 0 2 4" /></svg>
          Founding Believer
        </h2>
        {founded.length === 0 && (
          <div className="next-card text-center py-10">
            <p className="m-0" style={{ color: 'var(--text-muted)' }}>
              {isOwnProfile ? "You haven't backed anyone yet." : `${profile.user.name} hasn't backed anyone yet.`}
            </p>
            {isOwnProfile && <Link href="/next" className="next-btn-primary mt-4 inline-flex px-5 py-2.5 rounded-[10px] text-sm">Browse NEXT</Link>}
          </div>
        )}
        {track.picks > 0 && (
          <div className="next-card p-5 flex flex-col gap-3">
            <p className="m-0 text-xs font-mono uppercase tracking-[0.08em]" style={{ color: 'var(--text-faint)' }}>Track record</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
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
        {founded.map((f) => (
          <Link
            key={f.id}
            id={`founding-${f.artist_id}`}
            href={isOwnProfile ? `/next/artists/${f.artist_id}/founding-believer` : `/next/proof/${f.id}`}
            className="next-card next-card-hover flex items-center gap-4 px-5 py-4"
          >
            <ArtistAvatar name={f.artist_name} photoUrl={f.artist_photo_url} />
            <div className="min-w-0 flex-1">
              <div className="font-display font-semibold truncate">{f.artist_name}</div>
              <div className="text-sm" style={{ color: 'var(--text-faint)' }}>
                Backed {new Date(f.purchased_at).toLocaleDateString()}
                {track.byRecord[f.id] && (
                  <>
                    {' · '}
                    <span
                      className="num"
                      style={{ color: track.byRecord[f.id].changePct > FLAT_BAND_PCT ? 'var(--up)' : track.byRecord[f.id].changePct < -FLAT_BAND_PCT ? 'var(--down)' : undefined }}
                    >
                      {track.byRecord[f.id].changePct > 0 ? '+' : ''}{track.byRecord[f.id].changePct}%
                    </span>{' '}
                    price since
                  </>
                )}
                {f.followers_count != null && ` · ${f.followers_count.toLocaleString()} followers then`}
                {isOwnProfile && ' · View full receipt →'}
              </div>
            </div>
            {f.discovery_rank <= EARLY_DISCOVERY_RANK_THRESHOLD && (
              <span
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold shrink-0"
                style={{ background: 'var(--gold-dim)', borderColor: 'var(--gold-line)', color: 'var(--gold)' }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--gold)" strokeWidth={2}><path d="M8 21h8M12 17v4M17 5V3H7v2M17 5a5 5 0 0 1-5 5 5 5 0 0 1-5-5M17 5h2a2 2 0 0 1-2 4M7 5H5a2 2 0 0 0 2 4" /></svg>
                #{f.discovery_rank} backer
              </span>
            )}
          </Link>
        ))}
      </div>

      </>)}

      {profile.accountType !== 'artist' && (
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
      )}

      {publicTakes.length > 0 && (
        <div className="flex flex-col gap-3" data-testid="profile-takes">
          <h2 className="font-display font-bold text-lg m-0">Takes</h2>
          {publicTakes.map((t) => (
            <Link key={t.id} href={`/next/artists/${t.artist_id}`} className="next-card next-card-hover px-5 py-4 flex flex-col gap-1">
              <span className="text-xs" style={{ color: 'var(--text-faint)' }}>On {t.artist_name} · {new Date(t.created_at).toLocaleDateString()}</span>
              <span className="text-[14px] leading-relaxed whitespace-pre-wrap">{t.body}</span>
            </Link>
          ))}
        </div>
      )}

      {isOwnProfile && (
        <div className="flex flex-col gap-3">
          <h2 className="font-display font-bold text-lg m-0 flex items-center gap-2">💬 Your Takes</h2>
          {myTakes.length === 0 ? (
            <div className="next-card text-center py-10">
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>You haven&apos;t shared a take yet.</p>
              <Link href="/next/feed" className="next-btn-primary mt-4 inline-flex px-5 py-2.5 rounded-[10px] text-sm">Go to Feed</Link>
            </div>
          ) : (
            <MyTakesList
              initial={myTakes.map((t) => ({ id: t.id, body: t.body, artistId: t.artist_id, artistName: t.artist_name, createdAt: t.created_at }))}
            />
          )}
        </div>
      )}
    </div>
  );
}
