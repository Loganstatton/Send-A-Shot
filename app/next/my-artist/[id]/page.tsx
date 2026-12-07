import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { requireArtistOwner } from '@/lib/auth';
import { getBackerCountsByArtist, getFoundingBelieverCountForArtist, getNextArtist, getPublicScoreChanges, getScoreHistory, getWatchCountsByArtist } from '@/lib/db';
import { formatCents } from '@/lib/format';
import PriceChart from '@/components/PriceChart';
import ScoreExplainer from '@/components/next/ScoreExplainer';
import ArtistDashboardNoteForm from '@/components/next/ArtistDashboardNoteForm';
import ArtistProfileEditForm from '@/components/next/ArtistProfileEditForm';
import ArtistPhotoSubmitForm from '@/components/next/ArtistPhotoSubmitForm';
import ArtistRequestForm from '@/components/next/ArtistRequestForm';
import { getArtistProfileStats, getOwnerRequests, OWNER_KINDS, REQUEST_KIND_LABELS } from '@/lib/artist-requests';
import { headers } from 'next/headers';
import ArtistPromoKit from '@/components/next/ArtistPromoKit';
import { appBaseUrl, artistShareUrl, FOUNDING_EDITION_SPOTS, foundingSpotsLeft, getArtistLinkStats, promoPosts } from '@/lib/artist-promo';
import { ARTIST_EARNINGS_SHARE_PCT } from '@/lib/artist-signup';
import { getArtistBackers } from '@/lib/artist-backers';
import ArtistBackersList from '@/components/next/ArtistBackersList';

export async function generateMetadata(props: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const params = await props.params;
  const id = Number(params.id);
  const row = Number.isInteger(id) ? await getNextArtist(id) : undefined;
  return { title: row ? `${row.artist.name} — My Artist` : 'My Artist' };
}

export const dynamic = 'force-dynamic';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="next-card p-4">
      <div className="text-xs mb-1" style={{ color: 'var(--text-faint)' }}>{label}</div>
      <div className="num text-lg font-bold">{value}</div>
    </div>
  );
}

// Stats/score/price history are read-only — the same public-safe data any
// NEXT trader already sees on the artist's own page (app/next/artists/[id]),
// just framed for the artist. Pre-beta migration: the profile fields below
// (bio, genre, location, links, photo) ARE now artist-editable — see
// CLAIMED_ARTIST_EDITABLE_FIELDS/setArtistPhotoByOwner in lib/db.ts for the
// exact whitelist. Everything outside that whitelist (name, stage, Scout
// notes, the Breakout Score inputs, internal discovery info) stays
// Scout-only; an artist wanting a change there sends it via
// ArtistDashboardNoteForm below instead.
export default async function MyArtistDashboardPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  const { artist, user } = await requireArtistOwner(id);

  const row = await getNextArtist(id);
  if (!row) notFound();
  const { score, priceCents, priceHistory } = row;
  const scoreHistory = await getScoreHistory(id);
  const scoreChanges = await getPublicScoreChanges(artist.id);
  const backerCount = (await getBackerCountsByArtist())[id] ?? 0;
  const earlyBackerCount = await getFoundingBelieverCountForArtist(id);
  const watchCount = (await getWatchCountsByArtist())[id] ?? 0;
  const stats = await getArtistProfileStats(id, 30);
  const requests = await getOwnerRequests(id, user.id);
  // The promo kit (lib/artist-promo.ts)
  const h = await headers();
  const origin = h.get('host') ? `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('host')}` : undefined;
  const link = artistShareUrl(id, appBaseUrl(origin));
  const spotsLeft = foundingSpotsLeft(earlyBackerCount);
  const linkStats = await getArtistLinkStats(id, 30);
  const backers = await getArtistBackers(id);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-xs uppercase tracking-[0.06em] font-mono m-0" style={{ color: 'var(--text-faint)' }}>Artist Dashboard</p>
        <h1 className="font-display font-bold text-[28px] m-0">{artist.name}</h1>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="NEXT Score" value={score.toFixed(0)} />
        <Stat label="NEXT Price" value={formatCents(priceCents)} />
        <Stat label="Backers" value={backerCount.toLocaleString()} />
        <Stat label="Watching" value={watchCount.toLocaleString()} />
      </div>

      <div className="next-card px-5 py-4 flex items-center gap-3 flex-wrap" data-testid="founding-spots" style={{ borderColor: 'var(--gold-line)' }}>
        <span className="font-display font-bold text-[15px]" style={{ color: 'var(--gold)' }}>
          {spotsLeft > 0 ? `${spotsLeft} of ${FOUNDING_EDITION_SPOTS} Founding Edition spots left` : 'Founding Edition is full'}
        </span>
        <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          {spotsLeft > 0 ? 'Your first 10 backers get a Founding Edition card with their backer number — your best reason for fans to come now.' : `All ${FOUNDING_EDITION_SPOTS} of your first backers have their Founding Edition cards.`}
        </span>
      </div>

      <ArtistBackersList backers={backers.backers} total={backers.total} stillBacking={backers.stillBacking} />

      <ArtistPromoKit artistName={artist.name} link={link} qrUrl={`/api/next/artists/${id}/qr`} imageUrl={`/api/next/artists/${id}/promo-image`} posts={promoPosts(artist.name, link, spotsLeft)} />

      <section aria-labelledby="link-stats" className="next-card p-6 flex flex-col gap-4" data-testid="link-stats">
        <h2 id="link-stats" className="font-display font-bold text-lg m-0">What your link brought in — last {linkStats.days} days</h2>
        <div className="grid grid-cols-3 gap-4">
          <Stat label="Visits" value={linkStats.visits.toLocaleString()} />
          <Stat label="Signed up" value={linkStats.signups.toLocaleString()} />
          <Stat label="Backed you" value={linkStats.backers.toLocaleString()} />
        </div>
        <p className="m-0 text-xs" style={{ color: 'var(--text-faint)' }}>
          Counts people who opened your link, signed up within 30 days of opening it, or backed you for the first time after opening it. Never who they are.
        </p>
      </section>

      <section aria-labelledby="earnings" className="next-card p-6 flex flex-col gap-3" data-testid="earnings">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 id="earnings" className="font-display font-bold text-lg m-0">Earnings</h2>
          <span className="text-[11.5px] px-2.5 py-1 rounded-full border" style={{ color: 'var(--text-faint)', borderColor: 'var(--border-soft)' }}>Not active yet</span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Earned so far" value="$0.00" />
          <Stat label="Backers so far" value={earlyBackerCount.toLocaleString()} />
        </div>
        <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          Right now nobody can buy Credits, so backing you involves no real money and nothing is earned. We plan to let fans buy Credits,
          and to pay artists a share — planned at {ARTIST_EARNINGS_SHARE_PCT}% of what NEXT receives when paid Credits are spent backing you.
          That starts only under updated Artist Terms you&apos;d accept first; this panel will show it when it does.
        </p>
      </section>

      <div className="next-card p-6">
        <div className="text-xs uppercase tracking-[0.06em] font-mono mb-1.5" style={{ color: 'var(--text-faint)' }}>NEXT Price</div>
        <PriceChart points={priceHistory.map((p) => ({ recorded_at: p.recorded_at, value: p.price_cents }))} format="cents" />
      </div>

      <div className="next-card p-6">
        <div className="text-xs uppercase tracking-[0.06em] font-mono mb-1.5" style={{ color: 'var(--text-faint)' }}>NEXT Score</div>
        <PriceChart
          points={scoreHistory.map((s) => ({ recorded_at: s.recorded_at, value: s.breakout_score }))}
          format="number"
          color="var(--ember)"
        />
        <div className="mt-5 pt-5" style={{ borderTop: '1px solid var(--border-soft)' }}>
          <ScoreExplainer ratings={artist} rationale={artist.score_rationale} scoredAt={artist.scored_at} changes={scoreChanges} />
        </div>
      </div>

      {earlyBackerCount > 0 && (
        <p className="m-0 text-sm" style={{ color: 'var(--text-faint)' }}>
          {earlyBackerCount} {earlyBackerCount === 1 ? 'person has' : 'people have'} backed you on NEXT so far, each with a permanent,
          dated record of when they did.
        </p>
      )}

      <section aria-labelledby="profile-analytics" className="next-card p-6 flex flex-col gap-4">
        <h2 id="profile-analytics" className="font-display font-bold text-lg m-0">Your profile on NEXT — last {stats.days} days</h2>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <Stat label="Page views" value={stats.pageViews.toLocaleString()} />
          <Stat label="Preview plays" value={stats.previewPlays.toLocaleString()} />
          <Stat label="Listeners" value={stats.listeners.toLocaleString()} />
          <Stat label="New watchers" value={stats.newWatchers.toLocaleString()} />
          <Stat label="New backers" value={stats.newBackers.toLocaleString()} />
        </div>
        <p className="m-0 text-xs" style={{ color: 'var(--text-faint)' }}>
          Activity on NEXT only. Listeners are signed-in players who played your preview here; plays on YouTube itself aren&apos;t counted.
        </p>
      </section>

      <ArtistPhotoSubmitForm artistId={id} currentPhotoUrl={artist.photo_url} />

      <ArtistProfileEditForm
        artistId={id}
        initial={{
          bio: artist.bio, genre: artist.genre, location: artist.location, website_url: artist.website_url,
          tiktok_url: artist.tiktok_url, instagram_url: artist.instagram_url, youtube_url: artist.youtube_url,
          spotify_url: artist.spotify_url, soundcloud_url: artist.soundcloud_url, featured_video_id: artist.featured_video_id,
        }}
      />

      <ArtistDashboardNoteForm artistId={id} />

      <section aria-labelledby="artist-requests" className="next-card p-6 flex flex-col gap-4">
        <h2 id="artist-requests" className="font-display font-bold text-lg m-0">Corrections, rating reviews and removal</h2>
        <ArtistRequestForm
          artistId={id}
          idPrefix="owner-request"
          intro="A person at NEXT reviews every request and replies here."
          kinds={OWNER_KINDS.map((k) => ({
            value: k,
            label: REQUEST_KIND_LABELS[k],
            hint: k === 'correction'
              ? 'Something on your profile that you can’t edit yourself (like your name) is wrong.'
              : k === 'rating_review'
              ? 'Ask a Scout to look at your rating again — for example after a new release. Ratings can’t be bought or negotiated.'
              : 'Your profile is taken off NEXT: nobody can newly back you. Existing backers keep their records and can still sell.',
          }))}
        />
        {requests.length > 0 && (
          <ul className="list-none p-0 m-0 flex flex-col gap-2 pt-3" style={{ borderTop: '1px solid var(--border-soft)' }}>
            {requests.map((r) => (
              <li key={r.id} className="text-sm">
                <span className="font-semibold">{REQUEST_KIND_LABELS[r.kind]}</span>
                <span style={{ color: 'var(--text-faint)' }}> · {new Date(r.created_at).toLocaleDateString()} · </span>
                <span style={{ color: r.status === 'open' ? 'var(--text-muted)' : r.status === 'resolved' ? 'var(--up)' : 'var(--down)' }}>
                  {r.status === 'open' ? 'Waiting for review' : r.status === 'resolved' ? 'Done' : 'Not changed'}
                </span>
                {r.resolution_note && <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>NEXT: {r.resolution_note}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
