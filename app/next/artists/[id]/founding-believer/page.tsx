import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getFoundingBelieverRecord, getNextArtist } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { formatCents } from '@/lib/format';
import ShareReceiptButton from '@/components/next/ShareReceiptButton';
import ShareToFeedButton from '@/components/next/ShareToFeedButton';
import CopyProofLinkButton from '@/components/next/CopyProofLinkButton';
import FoundingCard from '@/components/next/FoundingCard';
import { getFoundingCard } from '@/lib/founding-card';

export async function generateMetadata(props: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const params = await props.params;
  const row = await getNextArtist(Number(params.id));
  return { title: row ? `You Were Early — ${row.artist.name}` : 'Founding Believer' };
}

export const dynamic = 'force-dynamic';


// A player's permanent "you were early" card — the Founding Believer card from the commercial
// (components/next/FoundingCard), with how the Score and Price have moved since, and ways to share it.
function StatComparison({ label, then, now, tone }: { label: string; then: string; now: string; tone: 'up' | 'down' | 'flat' }) {
  return (
    <div className="flex flex-col gap-1.5 px-5 py-4 rounded-xl border" style={{ background: 'oklch(13% 0.01 40 / 0.6)', borderColor: 'var(--border-soft)' }}>
      <span className="text-[11px] font-mono uppercase tracking-[0.1em]" style={{ color: 'var(--text-faint)' }}>{label}</span>
      <div className="flex items-baseline gap-2">
        <span className="num text-sm" style={{ color: 'var(--text-faint)' }}>{then}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-faint)" strokeWidth={2.5}><path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span className="num text-lg font-bold" style={{ color: tone === 'up' ? 'var(--up)' : tone === 'down' ? 'var(--down)' : 'var(--text)' }}>{now}</span>
      </div>
    </div>
  );
}

export default async function FoundingBelieverReceiptPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  const row = await getNextArtist(id);
  if (!row) notFound();
  const record = await getFoundingBelieverRecord(user.id, id);
  if (!record) notFound();

  const { artist, score, priceCents } = row;

  const card = (await getFoundingCard(user.id, user.name, id))!;

  return (
    <div className="flex flex-col gap-6 max-w-[640px] mx-auto">
      <Link href={`/next/artists/${id}`} className="text-sm inline-flex items-center gap-1.5 w-fit" style={{ color: 'var(--text-faint)' }}>
        ← Back to {artist.name}
      </Link>

      {/* the card from the commercial, live: this player's name, number, date and price (components/next/FoundingCard) */}
      <div className="w-full max-w-[400px] mx-auto fb-page-card">
        <FoundingCard card={card} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StatComparison label="NEXT Score" then={record.next_score.toFixed(0)} now={score.toFixed(0)} tone={score >= record.next_score ? 'up' : 'down'} />
        <StatComparison label="NEXT Price" then={formatCents(record.next_price_cents)} now={formatCents(priceCents)} tone={priceCents >= record.next_price_cents ? 'up' : 'down'} />
      </div>

      {/* Outside the card on purpose: the card sways and tilts under the
          pointer, and buttons that never hold still are hard to hit. */}
      <div className="flex items-center gap-3 flex-wrap">
        <CopyProofLinkButton recordId={record.id} artistName={artist.name} />
        <ShareReceiptButton artistId={id} artistName={artist.name} />
        <ShareToFeedButton artistId={id} />
      </div>
    </div>
  );
}
