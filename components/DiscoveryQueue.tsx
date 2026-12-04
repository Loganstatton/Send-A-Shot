'use client';
import { LocalDateTime } from '@/components/LocalTime';
import { countryLabel } from '@/lib/us-only';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { DiscoveryCandidate } from '@/lib/types';
import ArtistAvatar from './ArtistAvatar';
import CandidateRating from './CandidateRating';
import { draftScore } from '@/lib/draft-score';
import type { ScoreInputs } from '@/lib/types';

export default function DiscoveryQueue({ initial }: { initial: DiscoveryCandidate[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [ratingId, setRatingId] = useState<number | null>(null);   // the candidate whose approval form is open
  const [listenId, setListenId] = useState<number | null>(null);   // the candidate whose video is playing here

  async function act(candidate: DiscoveryCandidate, action: 'watch' | 'pass' | 'approve', ratings?: ScoreInputs, dataOnly = false) {
    setBusyId(candidate.id);
    try {
      const res = await fetch(`/api/discovery/candidates/${candidate.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'approve' ? (dataOnly ? { action, ratings, dataOnly: true } : { action, ratings, listened: true }) : { action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Action failed');

      setItems((prev) => prev.filter((c) => c.id !== candidate.id));
      if (action === 'approve' && data.artist) {
        router.push(`/artists/${data.artist.id}`);
      }
      router.refresh();
    } catch (err: any) {
      alert(err.message ?? 'Something went wrong.');
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) {
    return (
      <div className="card text-center py-12">
        <p style={{ color: 'var(--text-muted)' }}>No new candidates right now. Run a scan, or check back after the next one.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((c) => {
        const busy = busyId === c.id;
        return (
          <div key={c.id} className="card flex items-start gap-4 flex-wrap">
            <ArtistAvatar name={c.name} photoUrl={c.photo_url} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold">{c.name}</span>
                <span className="badge text-xs">
                  {c.source === 'youtube' ? '🎥 YouTube' : c.source === 'public_submission' ? '🙋 Fan submission' : '🎵 Soundcharts'}
                </span>
                {c.soundcharts_uuid && c.source === 'youtube' && <span className="badge text-xs">🔗 Soundcharts matched</span>}
                {c.country && <span className="text-xs" style={{ color: 'var(--text-faint)' }}>{c.country}</span>}
              </div>
              {c.source === 'public_submission' && (
                <p className="text-xs mt-1" style={{ color: 'var(--text-faint)' }}>
                  Submitted by {c.submitted_by_name ?? 'a NEXT user'}
                  {c.submission_url && (
                    <>
                      {' · '}
                      <a href={c.submission_url} target="_blank" rel="noreferrer" className="underline">{c.submission_url}</a>
                    </>
                  )}
                </p>
              )}
              <p className="text-sm mt-1" style={{ color: 'var(--accent)' }}>{c.flagged_reason}</p>
              {c.yt_video_id && (
                // Listen here before deciding: the video plays in the card (loaded only when asked for), with links
                // to the video and the whole channel, where fan pages, reposts and AI channels give themselves away.
                <div className="mt-2 flex flex-col gap-2">
                  <div className="flex items-center gap-3 flex-wrap text-sm">
                    <button type="button" className="btn btn-primary text-sm" data-testid="listen" onClick={() => setListenId(listenId === c.id ? null : c.id)}>
                      {listenId === c.id ? 'Hide video' : '▶ Listen'}
                    </button>
                    <a href={`https://www.youtube.com/watch?v=${c.yt_video_id}`} target="_blank" rel="noreferrer" className="underline">Open on YouTube</a>
                    {c.yt_channel_id && (
                      <a href={`https://www.youtube.com/channel/${c.yt_channel_id}`} target="_blank" rel="noreferrer" className="underline">Their channel</a>
                    )}
                  </div>
                  {listenId === c.id && (
                    <iframe
                      title={`${c.name} on YouTube`}
                      src={`https://www.youtube-nocookie.com/embed/${c.yt_video_id}?autoplay=1&rel=0`}
                      className="w-full max-w-[560px] aspect-video rounded-lg border-0"
                      allow="autoplay; encrypted-media; picture-in-picture"
                      allowFullScreen
                    />
                  )}
                </div>
              )}
              {c.yt_example_comment_2 && (
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                  💬 &ldquo;{c.yt_example_comment_2}&rdquo; ({c.yt_example_comment_2_likes ?? 0} like{c.yt_example_comment_2_likes === 1 ? '' : 's'})
                </p>
              )}
              <div className="num text-xs mt-1 flex gap-3 flex-wrap" style={{ color: 'var(--text-faint)' }}>
                {c.followers_count != null && <span>{c.followers_count.toLocaleString('en-US')} Spotify followers</span>}
                {c.yt_view_count != null && <span>{c.yt_view_count.toLocaleString('en-US')} YouTube views</span>}
                {c.yt_channel_subscriber_count != null && <span>{c.yt_channel_subscriber_count.toLocaleString('en-US')} subscribers</span>}
                {c.yt_channel_country != null && <span data-testid="candidate-country">Country: {countryLabel(c.yt_channel_country)}</span>}
                {!c.yt_channel_country && c.source === 'youtube' && (
                  <span data-testid="listen-first" className="font-semibold" style={{ color: 'var(--down)' }}>Listen before approving: country not listed (could be outside the US, or AI)</span>
                )}
                {c.yt_hype_comment_rate != null && (
                  <span>{Math.round(c.yt_hype_comment_rate * 1000) / 10}% hype comments{c.yt_comments_analyzed != null ? ` (of ${c.yt_comments_analyzed})` : ''}</span>
                )}
                <span>Detected <LocalDateTime iso={c.discovered_at} dateOnly /></span>
              </div>
              <p className="text-xs mt-1 m-0" data-testid="draft-score">Draft NEXT Score <span className="num font-semibold">{draftScore(c).score}</span>
                <span style={{ color: 'var(--text-faint)' }}> · from YouTube data, for you to review before approving</span></p>
              {ratingId === c.id && (
                <CandidateRating candidate={c} busy={busy} onApprove={(ratings, dataOnly) => act(c, 'approve', ratings, dataOnly)} onCancel={() => setRatingId(null)} />
              )}
            </div>
            <div className="flex gap-2 shrink-0">
              <button type="button" className="btn text-sm" disabled={busy} onClick={() => act(c, 'pass')}>Pass</button>
              <button type="button" className="btn text-sm" disabled={busy} onClick={() => act(c, 'watch')}>Watch</button>
              <button type="button" className="btn btn-primary text-sm" disabled={busy || ratingId === c.id} onClick={() => setRatingId(c.id)}>
                Review &amp; rate
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
