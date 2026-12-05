'use client';
import { useState } from 'react';

// The photo on an Artist's NEXT page. Upload a file (re-encoded and stored on our side, lib/user-images.ts) or, as
// before, give a direct link. Either way the artist confirms the rights, and setArtistPhotoByOwner (lib/db.ts) records
// the uploader, upload time and rights-confirmation time.
export default function ArtistPhotoSubmitForm({ artistId, currentPhotoUrl }: { artistId: number; currentPhotoUrl?: string }) {
  const [photoUrl, setPhotoUrl] = useState('');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState(currentPhotoUrl);
  const [uploading, setUploading] = useState(false);

  async function upload(file: File) {
    if (!rightsConfirmed) { setError('Tick the box to confirm you own this photo or have permission to use it.'); return; }
    setUploading(true);
    setError(null);
    const fd = new FormData();
    fd.set('photo', file);
    fd.set('rightsConfirmed', 'true');
    const res = await fetch(`/api/next/my-artist/${artistId}/photo/upload`, { method: 'POST', body: fd }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setUploading(false);
    if (!res?.ok) { setError(data?.error ?? 'Upload failed — try again.'); return; }
    setSaved(data.photo_url); setCurrent(data.photo_url); setRightsConfirmed(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/next/my-artist/${artistId}/photo`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoUrl, rightsConfirmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Something went wrong.');
      setSaved(data.photo_url);
      setCurrent(data.photo_url);
      setPhotoUrl('');
      setRightsConfirmed(false);
    } catch (err: any) {
      setError(err.message ?? 'Something went wrong.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="next-card p-6 flex flex-col gap-3">
      <div>
        <p className="text-xs uppercase tracking-[0.06em] font-mono m-0" style={{ color: 'var(--text-faint)' }}>Profile photo</p>
        <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-faint)' }}>
          Upload a photo (JPEG, PNG, WebP or GIF, up to 8 MB; cropped square, location data removed), or paste a direct link.
          Replaces whatever photo is showing on your page.
        </p>
      </div>
      {current && (
        // eslint-disable-next-line @next/next/no-img-element -- our own upload or the artist's own link, not a next/image candidate.
        <img src={current} alt="Current profile photo" className="w-20 h-20 rounded-full object-cover" style={{ background: 'var(--surface-2)' }} />
      )}
      <label className="flex items-start gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
        <input type="checkbox" checked={rightsConfirmed} onChange={(e) => setRightsConfirmed(e.target.checked)} className="mt-0.5" />
        <span>I own this content or have permission to provide it for use on NEXT.</span>
      </label>
      <label className="next-btn-primary text-sm px-4 py-2.5 rounded-lg self-start cursor-pointer" aria-disabled={uploading}>
        {uploading ? 'Uploading…' : 'Upload a photo'}
        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" disabled={uploading}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
      </label>
      <p className="text-xs m-0" style={{ color: 'var(--text-faint)' }}>Or use a link:</p>
      <input
        className="w-full rounded-[10px] px-3.5 py-2.5 text-sm outline-none"
        style={{ border: '1px solid var(--border-soft)', background: 'var(--bg)', color: 'var(--text)' }}
        value={photoUrl}
        onChange={(e) => setPhotoUrl(e.target.value)}
        placeholder="https://…jpg"
        type="url"
      />
      {error && <p className="text-sm m-0" style={{ color: 'var(--down)' }}>{error}</p>}
      {saved && <p className="text-sm m-0" style={{ color: 'var(--up)' }}>Photo updated.</p>}
      <button type="submit" className="next-btn-primary text-sm px-4 py-2.5 rounded-lg self-start" disabled={saving || !photoUrl.trim() || !rightsConfirmed}>
        {saving ? 'Saving…' : 'Use this link'}
      </button>
    </form>
  );
}
