'use client';
import { useState } from 'react';
import Link from 'next/link';

// Settings → Blocked: everyone you've blocked (lib/profile-social.ts), with Unblock.
export default function BlockedList({ initial }: { initial: { id: number; name: string }[] }) {
  const [people, setPeople] = useState(initial);
  const [busy, setBusy] = useState<number | null>(null);
  async function unblock(id: number) {
    setBusy(id);
    const res = await fetch(`/api/next/profile-block/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ block: false }) }).catch(() => null);
    setBusy(null);
    if (res?.ok) setPeople((p) => p.filter((x) => x.id !== id));
  }
  return (
    <section className="max-w-lg mx-auto card space-y-3 mt-6" aria-labelledby="blocked-title" data-testid="blocked-list">
      <h2 id="blocked-title" className="font-semibold text-neutral-100">Blocked</h2>
      {people.length === 0 ? (
        <p className="text-sm text-neutral-400 m-0">You haven&apos;t blocked anyone. You can block someone from the ··· menu on their profile.</p>
      ) : (
        <ul className="list-none p-0 m-0 flex flex-col gap-2">
          {people.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 text-sm">
              <Link href={`/next/profile/${p.id}`} className="underline">{p.name}</Link>
              <button type="button" className="btn" disabled={busy === p.id} onClick={() => unblock(p.id)}>{busy === p.id ? 'Unblocking…' : 'Unblock'}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
