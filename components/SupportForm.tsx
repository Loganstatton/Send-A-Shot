'use client';
import { useState } from 'react';
import { SUPPORT_TOPICS, type SupportTopic } from '@/lib/support-topics';

// The Support page's contact form (lib/support.ts). Works signed out; a signed-in player's name and email are filled in.
export default function SupportForm({ name: initialName = '', email: initialEmail = '' }: { name?: string; email?: string }) {
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [topic, setTopic] = useState<SupportTopic | ''>('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState('sending'); setError('');
    const res = await fetch('/api/support', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email, topic, message, website }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setState('idle'); setError(data.error ?? 'We couldn’t send that — check your connection and try again.'); return; }
    setState('sent');
  }

  if (state === 'sent') {
    return (
      <div role="status" className="rounded-xl p-4" style={{ border: '1px solid var(--border-soft)', background: 'var(--surface-2)' }} data-testid="support-sent">
        <p className="m-0 font-semibold">Thanks — we got your message.</p>
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>We reply by email to {email}, usually within a day.</p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Contact support">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-sm">Your name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" />
        </label>
        <label className="flex flex-col gap-1 text-sm">Email we can reply to
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={200} autoComplete="email" />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm">What&apos;s it about?
        <select className="input" value={topic} onChange={(e) => setTopic(e.target.value as SupportTopic)} required>
          <option value="" disabled>Choose one</option>
          {(Object.keys(SUPPORT_TOPICS) as SupportTopic[]).map((k) => <option key={k} value={k}>{SUPPORT_TOPICS[k]}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">Message
        <textarea className="input min-h-[120px]" value={message} onChange={(e) => setMessage(e.target.value)} required minLength={10} maxLength={4000}
          placeholder="What happened? If it’s about your account, say the email you signed up with." />
      </label>
      {/* Hidden from people; bots fill it in. */}
      <label className="hidden" aria-hidden="true">Website <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
      {error && <p role="alert" className="m-0 text-sm" style={{ color: 'var(--down)' }}>{error}</p>}
      <div><button type="submit" className="btn btn-primary" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send message'}</button></div>
    </form>
  );
}
