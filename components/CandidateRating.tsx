'use client';
import { useMemo, useState } from 'react';
import { breakoutScore } from '@/lib/scoring';
import { draftScore } from '@/lib/draft-score';
import { SCORE_LABELS, SCORE_WEIGHTS, type DiscoveryCandidate, type ScoreInputs } from '@/lib/types';

const KEYS = Object.keys(SCORE_WEIGHTS) as (keyof ScoreInputs)[];

// The approval form for a discovery candidate: every factor pre-filled from the data draft (lib/draft-score.ts),
// the reason beside each one, and the four that need a person marked. The reviewer adjusts, confirms they
// listened, and approves with the NEXT Score shown — what players will see.
export default function CandidateRating({ candidate, busy, onApprove, onCancel }: {
  candidate: DiscoveryCandidate; busy: boolean; onApprove: (ratings: ScoreInputs, dataOnly?: boolean) => void; onCancel: () => void;
}) {
  const draft = useMemo(() => draftScore(candidate), [candidate]);
  const [ratings, setRatings] = useState<ScoreInputs>(draft.ratings);
  const [listened, setListened] = useState(false);
  const score = breakoutScore(ratings);
  const listenUrl = candidate.yt_video_id ? `https://www.youtube.com/watch?v=${candidate.yt_video_id}` : candidate.submission_url;

  return (
    <div className="w-full mt-3 rounded-lg border p-3 space-y-3" style={{ borderColor: 'var(--border)' }} data-testid="candidate-rating">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-sm">
          NEXT Score <span className="num font-bold text-base" data-testid="rating-total">{score}</span>
          <span style={{ color: 'var(--text-faint)' }}> · data draft {draft.score} ({draft.dataFactors} of 8 factors from YouTube data)</span>
        </div>
        {listenUrl && <a href={listenUrl} target="_blank" rel="noreferrer" className="btn text-xs">▶ Listen</a>}
      </div>
      <ul className="list-none p-0 m-0 space-y-2">
        {KEYS.map((k) => (
          <li key={k} className="grid gap-1 sm:grid-cols-[13rem_1fr] items-start">
            <label htmlFor={`rate-${candidate.id}-${k}`} className="text-xs">
              <span className="font-semibold">{SCORE_LABELS[k]}</span>
              <span style={{ color: 'var(--text-faint)' }}> · {SCORE_WEIGHTS[k]}%</span>
              <span className="badge text-[10px] ml-1.5" style={draft.basis[k].from === 'data' ? {} : { color: 'var(--fire)', borderColor: 'var(--fire-line)' }}>
                {draft.basis[k].from === 'data' ? 'from data' : 'needs a listen'}
              </span>
            </label>
            <div>
              <div className="flex items-center gap-2">
                <input id={`rate-${candidate.id}-${k}`} type="range" min={0} max={10} step={1} value={ratings[k]} className="flex-1"
                  onChange={(e) => setRatings((r) => ({ ...r, [k]: Number(e.target.value) }))} />
                <span className="num text-sm w-10 text-right">{ratings[k]}/10</span>
              </div>
              <p className="text-[11px] m-0" style={{ color: 'var(--text-faint)' }}>{draft.basis[k].reason}</p>
            </div>
          </li>
        ))}
      </ul>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={listened} onChange={(e) => setListened(e.target.checked)} />
        <span>I listened to their music and set the &ldquo;needs a listen&rdquo; ratings myself.</span>
      </label>
      <div className="flex gap-2 flex-wrap">
        <button type="button" className="btn btn-primary text-sm" disabled={busy || !listened} onClick={() => onApprove(ratings)}>
          {busy ? 'Working…' : `Approve onto NEXT with Score ${score}`}
        </button>
        <button type="button" className="btn text-sm" disabled={busy} onClick={() => onApprove(ratings, true)}>
          Approve from data only
        </button>
        <button type="button" className="btn text-sm" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
      <p className="text-[11px] m-0" style={{ color: 'var(--text-faint)' }}>
        &ldquo;From data only&rdquo; puts them on NEXT now, with players told the Score comes from public data and a Scout review is
        pending. Saving their ratings later (after listening) removes that note.
      </p>
    </div>
  );
}
