'use client';
import { createContext, useContext, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ProfilePost } from '@/lib/profile-social';
import ArtistAvatar from '@/components/ArtistAvatar';

const POST_MAX = 1000;     // mirrors lib/profile-social.ts
const COMMENT_MAX = 500;
const COMMENTS_SHOWN = 3;

const inputStyle: React.CSSProperties = { border: '1px solid var(--border-soft)', background: 'var(--bg)', color: 'var(--text)' };
const faint = { color: 'var(--text-faint)' };
const muted = { color: 'var(--text-muted)' };

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, data: { error: 'Couldn’t reach NEXT — check your connection.' } };
  }
}
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const host = (href: string) => { try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return href; } };

// A profile header shows the follower count in its counts row and the Follow button below the bio; both read this, so
// following updates the number at once. Without the provider (an artist's page), FollowButton shows its own count.
type FollowState = { followers: number; setFollowers: (n: number) => void };
const FollowContext = createContext<FollowState | null>(null);
export function FollowStateProvider({ initialFollowers, children }: { initialFollowers: number; children: React.ReactNode }) {
  const [followers, setFollowers] = useState(initialFollowers);
  return <FollowContext.Provider value={{ followers, setFollowers }}>{children}</FollowContext.Provider>;
}
export function FollowerCount() {
  const ctx = useContext(FollowContext);
  const n = ctx?.followers ?? 0;
  return <span className="num font-bold text-[17px] leading-none" style={{ color: 'var(--text)' }} data-testid="follower-count">{n.toLocaleString()}</span>;
}

export function FollowButton({ profileId, initialFollowing, initialFollowers, signedIn, wide = false }: { profileId: number; initialFollowing: boolean; initialFollowers: number; signedIn: boolean; wide?: boolean }) {
  const ctx = useContext(FollowContext);
  const [following, setFollowing] = useState(initialFollowing);
  const [ownFollowers, setOwnFollowers] = useState(initialFollowers);
  const followers = ctx ? ctx.followers : ownFollowers;
  const setFollowers = ctx ? ctx.setFollowers : setOwnFollowers;
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    const r = await call(`/api/next/profile-follow/${profileId}`, 'POST', { follow: !following });
    setBusy(false);
    if (r.ok) { setFollowing(!following); setFollowers(Number(r.data.followers)); }
  }
  const size = wide ? 'flex-1 justify-center px-4 py-2 rounded-[10px] text-[13.5px]' : 'px-4 py-1.5 rounded-[9px] text-[13px]';
  const button = signedIn ? (
    <button type="button" onClick={toggle} disabled={busy} aria-pressed={following}
      className={`${following ? 'next-btn-ghost' : 'next-btn-primary'} ${size} font-bold inline-flex items-center`}>
      {following ? 'Following' : 'Follow'}
    </button>
  ) : (
    <Link href={`/login?next=${encodeURIComponent(`/next/profile/${profileId}`)}`} className={`next-btn-primary ${size} font-bold inline-flex items-center`}>Follow</Link>
  );
  if (ctx) return button;
  return (
    <div className="flex items-center gap-3">
      <span className="text-sm" style={muted} data-testid="follower-count"><strong style={{ color: 'var(--text)' }}>{followers.toLocaleString()}</strong> {followers === 1 ? 'follower' : 'followers'}</span>
      {button}
    </div>
  );
}

function Composer() {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function post(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const r = await call('/api/next/profile-posts', 'POST', { body, link });
    setBusy(false);
    if (!r.ok) { setError(String(r.data.error ?? 'Couldn’t post — try again.')); return; }
    setBody(''); setLink('');
    router.refresh();
  }
  return (
    <form onSubmit={post} className="next-card p-4 flex flex-col gap-2.5" data-testid="post-composer">
      <label htmlFor="profile-post-body" className="sr-only">New post</label>
      <textarea id="profile-post-body" rows={3} maxLength={POST_MAX} value={body} onChange={(e) => setBody(e.target.value)}
        placeholder="Share a new release, a show, a find…" className="w-full rounded-[10px] px-3.5 py-2.5 text-sm outline-none" style={inputStyle} />
      <div className="flex flex-col sm:flex-row gap-2">
        <label htmlFor="profile-post-link" className="sr-only">Link (optional)</label>
        <input id="profile-post-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link (optional) — YouTube, Spotify, a ticket page…"
          className="flex-1 rounded-[10px] px-3.5 py-2 text-sm outline-none" style={inputStyle} />
        <button type="submit" disabled={busy || !body.trim()} className="next-btn-primary px-5 py-2 rounded-[9px] text-[13px] font-bold">{busy ? 'Posting…' : 'Post'}</button>
      </div>
      {error && <p role="alert" className="text-sm m-0" style={{ color: 'var(--down)' }}>{error}</p>}
    </form>
  );
}

function PostCard({ post, authorName, authorAvatar, viewerId, isOwner, isStaff }: {
  post: ProfilePost; authorName: string; authorAvatar: string | null; viewerId: number | null; isOwner: boolean; isStaff: boolean;
}) {
  const router = useRouter();
  const [liked, setLiked] = useState(post.liked_by_viewer);
  const [likes, setLikes] = useState(post.like_count);
  const [showAll, setShowAll] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reported, setReported] = useState<Set<string>>(new Set());
  const comments = showAll ? post.comments : post.comments.slice(-COMMENTS_SHOWN);

  async function like() {
    if (!viewerId) { router.push(`/login?next=${encodeURIComponent(`/next/profile/${post.author_id}`)}`); return; }
    const next = !liked;
    setLiked(next); setLikes((n) => n + (next ? 1 : -1));
    const r = await call(`/api/next/profile-posts/${post.id}/like`, 'POST', { liked: next });
    if (r.ok) setLikes(Number(r.data.likeCount)); else { setLiked(!next); setLikes((n) => n + (next ? -1 : 1)); }
  }
  async function sendComment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const r = await call(`/api/next/profile-posts/${post.id}/comments`, 'POST', { body: comment });
    setBusy(false);
    if (!r.ok) { setError(String(r.data.error ?? 'Couldn’t comment — try again.')); return; }
    setComment(''); setShowAll(true);
    router.refresh();
  }
  async function remove(url: string, what: string) {
    if (!window.confirm(`Delete this ${what}?`)) return;
    const r = await call(url, 'DELETE');
    if (r.ok) router.refresh(); else setError(String(r.data.error ?? 'Couldn’t delete.'));
  }
  async function flag(kind: 'post' | 'comment', id: number) {
    const reason = window.prompt('What’s wrong with it? (optional)');
    if (reason === null) return;
    const r = await call('/api/next/profile-reports', 'POST', { kind, id, reason });
    if (r.ok) setReported(new Set(reported).add(`${kind}:${id}`)); else setError(String(r.data.error ?? 'Couldn’t report.'));
  }
  const small = 'text-[12px] underline-offset-2 hover:underline';

  return (
    <article className="next-card p-5 flex flex-col gap-3" data-testid={`profile-post-${post.id}`}>
      <header className="flex items-center gap-3">
        <ArtistAvatar name={authorName} photoUrl={authorAvatar ?? undefined} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="font-display font-semibold truncate">{authorName}</div>
          <div className="text-[12px]" style={faint}>{when(post.created_at)}</div>
        </div>
        {(isOwner || isStaff) && <button type="button" className={small} style={faint} onClick={() => remove(`/api/next/profile-posts/${post.id}`, 'post')}>{isOwner ? 'Delete' : 'Hide'}</button>}
        {viewerId && !isOwner && (
          reported.has(`post:${post.id}`)
            ? <span className="text-[12px]" style={faint}>Reported</span>
            : <button type="button" className={small} style={faint} onClick={() => flag('post', post.id)}>Report</button>
        )}
      </header>
      <p className="m-0 text-[15px] leading-relaxed whitespace-pre-wrap break-words">{post.body}</p>
      {post.link_url && (
        <a href={post.link_url} target="_blank" rel="noopener noreferrer nofollow ugc" className="rounded-[10px] px-3.5 py-2.5 text-sm break-all"
          style={{ background: 'var(--surface-2)', border: '1px solid var(--border-soft)' }}>
          <span style={faint}>{host(post.link_url)} ↗</span>
        </a>
      )}
      <div className="flex items-center gap-4 text-[13px]" style={muted}>
        <button type="button" onClick={like} aria-pressed={liked} aria-label={liked ? 'Unlike' : 'Like'} className="flex items-center gap-1.5">
          <svg width="16" height="16" viewBox="0 0 24 24" fill={liked ? 'var(--ember)' : 'none'} stroke={liked ? 'var(--ember)' : 'currentColor'} strokeWidth={2}>
            <path d="M12 21s-7.5-4.6-9.5-9.2C1 8.2 3.2 4.5 7 4.5c2.1 0 3.6 1.1 5 3 1.4-1.9 2.9-3 5-3 3.8 0 6 3.7 4.5 7.3C19.5 16.4 12 21 12 21Z" />
          </svg>
          <span data-testid="like-count">{likes}</span>
        </button>
        <span>{post.comment_count} {post.comment_count === 1 ? 'comment' : 'comments'}</span>
      </div>
      {post.comments.length > 0 && (
        <div className="flex flex-col gap-2.5 pt-1" style={{ borderTop: '1px solid var(--border-soft)' }}>
          {post.comments.length > COMMENTS_SHOWN && !showAll && (
            <button type="button" className="text-[12.5px] text-left pt-2" style={faint} onClick={() => setShowAll(true)}>View all {post.comments.length} comments</button>
          )}
          {comments.map((c) => (
            <div key={c.id} className="flex items-start gap-2.5 pt-2" data-testid={`profile-comment-${c.id}`}>
              <ArtistAvatar name={c.user_name} photoUrl={c.user_avatar ?? undefined} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[13.5px] break-words">
                  <Link href={`/next/profile/${c.user_id}`} className="font-semibold">{c.user_name}</Link>{' '}
                  <span className="whitespace-pre-wrap">{c.body}</span>
                </p>
                <div className="flex items-center gap-3 mt-0.5">
                  <span className="text-[11.5px]" style={faint}>{when(c.created_at)}</span>
                  {(c.user_id === viewerId || isOwner || isStaff) && (
                    <button type="button" className={small} style={faint} onClick={() => remove(`/api/next/profile-comments/${c.id}`, 'comment')}>{c.user_id === viewerId || isOwner ? 'Delete' : 'Hide'}</button>
                  )}
                  {viewerId && c.user_id !== viewerId && (
                    reported.has(`comment:${c.id}`)
                      ? <span className="text-[11.5px]" style={faint}>Reported</span>
                      : <button type="button" className={small} style={faint} onClick={() => flag('comment', c.id)}>Report</button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {viewerId ? (
        <form onSubmit={sendComment} className="flex gap-2">
          <label htmlFor={`comment-${post.id}`} className="sr-only">Add a comment</label>
          <input id={`comment-${post.id}`} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={COMMENT_MAX} placeholder="Add a comment…"
            className="flex-1 rounded-[10px] px-3.5 py-2 text-sm outline-none" style={inputStyle} />
          <button type="submit" disabled={busy || !comment.trim()} className="next-btn-ghost px-4 py-2 rounded-[9px] text-[13px] font-semibold">Send</button>
        </form>
      ) : (
        <p className="m-0 text-[13px]" style={faint}>
          <Link href={`/login?next=${encodeURIComponent(`/next/profile/${post.author_id}`)}`} className="underline">Log in</Link> to like and comment.
        </p>
      )}
      {error && <p role="alert" className="text-sm m-0" style={{ color: 'var(--down)' }}>{error}</p>}
    </article>
  );
}

// The posts on an approved Artist's or Scout's profile (lib/profile-social.ts), with the composer on their own.
// inTab: inside a profile's Posts tab, where the tab already says "Posts" (the heading stays for screen readers).
export default function ProfileFeed({ posts, authorName, authorAvatar, viewerId, isOwner, isStaff, inTab = false }: {
  posts: ProfilePost[]; authorName: string; authorAvatar: string | null; viewerId: number | null; isOwner: boolean; isStaff: boolean; inTab?: boolean;
}) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="profile-posts-title">
      <h2 id="profile-posts-title" className={inTab ? 'sr-only' : 'font-display font-bold text-lg m-0'}>Posts</h2>
      {isOwner && <Composer />}
      {posts.length === 0 ? (
        <div className="next-card text-center py-8">
          <p className="m-0" style={muted}>{isOwner ? 'Your first post will show up here — and in your followers’ notifications.' : `${authorName} hasn’t posted yet.`}</p>
        </div>
      ) : (
        posts.map((p) => <PostCard key={p.id} post={p} authorName={authorName} authorAvatar={authorAvatar} viewerId={viewerId} isOwner={isOwner} isStaff={isStaff} />)
      )}
    </section>
  );
}
