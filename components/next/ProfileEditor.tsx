'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ArtistAvatar from '@/components/ArtistAvatar';

const BIO_MAX = 160;   // mirrors lib/profile-social.ts

// "Edit profile" on your own profile: upload or remove your photo (re-encoded on the server, lib/user-images.ts),
// and your one-line bio.
export default function ProfileEditor({ name, initialAvatar, initialBio }: { name: string; initialAvatar: string | null; initialBio: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [avatar, setAvatar] = useState(initialAvatar);
  const [bio, setBio] = useState(initialBio ?? '');
  const [busy, setBusy] = useState<'photo' | 'bio' | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    setBusy('photo'); setMsg(null);
    const fd = new FormData();
    fd.set('photo', file);
    const res = await fetch('/api/account/photo', { method: 'POST', body: fd }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok) { setMsg({ tone: 'err', text: data?.error ?? 'Upload failed — try again.' }); return; }
    setAvatar(data.avatar_url); setMsg({ tone: 'ok', text: 'Photo updated.' });
    router.refresh();
  }
  async function removePhoto() {
    setBusy('photo'); setMsg(null);
    const res = await fetch('/api/account/photo', { method: 'DELETE' }).catch(() => null);
    setBusy(null);
    if (!res?.ok) { setMsg({ tone: 'err', text: 'Couldn’t remove it — try again.' }); return; }
    setAvatar(null); router.refresh();
  }
  async function saveBio() {
    setBusy('bio'); setMsg(null);
    const res = await fetch('/api/account/bio', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bio }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok) { setMsg({ tone: 'err', text: data?.error ?? 'Couldn’t save — try again.' }); return; }
    setMsg({ tone: 'ok', text: 'Bio saved.' }); router.refresh();
  }

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold" data-testid="edit-profile">Edit profile</button>;
  }
  return (
    <section className="next-card p-5 flex flex-col gap-4 w-full max-w-[520px]" aria-labelledby="edit-profile-title" data-testid="profile-editor">
      <div className="flex items-center justify-between gap-2">
        <h2 id="edit-profile-title" className="font-display font-bold text-[17px] m-0">Edit profile</h2>
        <button type="button" onClick={() => setOpen(false)} className="next-btn-ghost px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold">Done</button>
      </div>
      <div className="flex items-center gap-4 flex-wrap">
        <ArtistAvatar name={name} photoUrl={avatar ?? undefined} size="lg" />
        <div className="flex flex-col gap-2">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" id="profile-photo-input" aria-label="Upload a profile photo"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
          <div className="flex gap-2 flex-wrap">
            <button type="button" disabled={busy === 'photo'} onClick={() => fileRef.current?.click()} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold">
              {busy === 'photo' ? 'Uploading…' : avatar ? 'Change photo' : 'Upload a photo'}
            </button>
            {avatar && <button type="button" disabled={busy === 'photo'} onClick={removePhoto} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Remove</button>}
          </div>
          <span className="text-[11.5px]" style={{ color: 'var(--text-faint)' }}>JPEG, PNG, WebP or GIF, up to 8 MB. We crop it square and remove location data.</span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="profile-bio" className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Bio</label>
        <textarea id="profile-bio" rows={2} maxLength={BIO_MAX} value={bio} onChange={(e) => setBio(e.target.value)}
          placeholder="What you listen to, who you found first…" className="w-full rounded-[10px] px-3.5 py-2.5 text-sm outline-none"
          style={{ border: '1px solid var(--border-soft)', background: 'var(--bg)', color: 'var(--text)' }} />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] num" style={{ color: 'var(--text-faint)' }}>{bio.length}/{BIO_MAX}</span>
          <button type="button" disabled={busy === 'bio'} onClick={saveBio} className="next-btn-primary px-4 py-2 rounded-[9px] text-[13px] font-bold">{busy === 'bio' ? 'Saving…' : 'Save bio'}</button>
        </div>
      </div>
      {msg && <p role={msg.tone === 'err' ? 'alert' : 'status'} className="m-0 text-[13px]" style={{ color: msg.tone === 'err' ? 'var(--down)' : 'var(--up)' }}>{msg.text}</p>}
    </section>
  );
}
