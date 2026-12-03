import { NextResponse } from 'next/server';
import { getInternalUser } from '@/lib/auth';
import { approveDiscoveryCandidate, setDiscoveryCandidateStatus, updateArtist } from '@/lib/db';
import { ArtistInput } from '@/lib/types';
import { getTopSongForArtist } from '@/lib/deezer';
import { parseRatings } from '@/lib/draft-score';

export const dynamic = 'force-dynamic';

export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await getInternalUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const id = Number(params.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });

  const body = (await req.json()) as { action?: 'watch' | 'pass' | 'approve'; ratings?: unknown; listened?: boolean; dataOnly?: boolean };
  if (body.action === 'watch' || body.action === 'pass') {
    const updated = await setDiscoveryCandidateStatus(id, body.action === 'watch' ? 'watching' : 'passed', user);
    if (!updated) return NextResponse.json({ error: 'candidate not found' }, { status: 404 });
    return NextResponse.json(updated);
  }
  if (body.action === 'approve') {
    // Approving puts the artist on NEXT with a NEXT Score players see, so it needs a person's eight ratings
    // (pre-filled from the data draft) and their confirmation that they listened.
    const ratings = parseRatings(body.ratings);
    if (!ratings) return NextResponse.json({ error: 'Set all eight ratings (0–10) before approving.' }, { status: 400 });
    // Either a person listened and set the ratings, or the artist goes on with the data draft, labelled for players.
    if (body.listened !== true && body.dataOnly !== true) return NextResponse.json({ error: 'Listen to the artist and confirm, or approve from data only.' }, { status: 400 });
    let artist = await approveDiscoveryCandidate(id, user, ratings, { dataOnly: body.listened !== true });
    if (!artist) return NextResponse.json({ error: 'candidate not found or already approved' }, { status: 404 });

    // Same best-effort, one-time Deezer top-song lookup as the manual Add
    // Artist flow — a candidate becoming a real artist is another "an
    // artist enters the roster" moment, so it gets the same treatment.
    if (!artist.top_song_url || !artist.photo_url) {
      const result = await getTopSongForArtist(artist.name).catch((err) => {
        console.error('[deezer-lookup] on-approve lookup threw for', artist!.name, err?.message);
        return null;
      });
      if (result?.ok) {
        artist = (await updateArtist(artist.id, result.data as ArtistInput)) ?? artist;
      } else if (result) {
        console.log('[deezer-lookup] on-approve lookup found no top song for', artist.name, `(${result.reason})`, result.error ?? '');
      }
    }

    return NextResponse.json({ artist });
  }
  return NextResponse.json({ error: "action must be 'watch', 'pass', or 'approve'" }, { status: 400 });
}
