'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { User } from '@/lib/types';
import GenrePrefsForm from './GenrePrefsForm';
import MutedArtistsCard from './MutedArtistsCard';

// Ends every other signed-in session (other browsers and phones); this one
// stays signed in. Changing the password does the same automatically.
function SessionsCard() {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  async function revoke() {
    setState('busy');
    const res = await fetch('/api/account/sessions', { method: 'POST' });
    setState(res.ok ? 'done' : 'error');
  }
  return (
    <div className="card space-y-2">
      <h2 className="font-semibold text-neutral-100">Signed-in devices</h2>
      <p className="text-xs text-neutral-400">Signed in somewhere you no longer use? This signs out every other browser and phone.</p>
      <button type="button" className="btn" onClick={revoke} disabled={state === 'busy'}>
        {state === 'busy' ? 'Signing out…' : 'Log out of all other devices'}
      </button>
      {state === 'done' && <p role="status" className="text-sm text-green-400">Done — every other device is signed out.</p>}
      {state === 'error' && <p role="alert" className="text-sm text-red-300">That didn't work — try again.</p>}
    </div>
  );
}

export default function SettingsForm({ user, genreOptions, genrePrefs, mutedArtists = [], emailEnabled = true }: { user: User; genreOptions: string[]; genrePrefs: string[]; mutedArtists?: { id: number; name: string }[]; emailEnabled?: boolean }) {
  const router = useRouter();

  // Profile
  const [name, setName] = useState(user.name);
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url ?? '');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [showPositionsPublicly, setShowPositionsPublicly] = useState(user.show_positions_publicly);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Notification preferences
  const [notifyWatchlistMoves, setNotifyWatchlistMoves] = useState(user.notify_watchlist_moves);
  const [notifyNewArtists, setNotifyNewArtists] = useState(user.notify_new_artists);
  const [notifyFoundingBeliever, setNotifyFoundingBeliever] = useState(user.notify_founding_believer);
  const [notifyPortfolioMilestones, setNotifyPortfolioMilestones] = useState(user.notify_portfolio_milestones);
  const [notifyLeaderboardRank, setNotifyLeaderboardRank] = useState(user.notify_leaderboard_rank);
  const [notifySocial, setNotifySocial] = useState(user.notify_social !== false);
  const [notifyChallenges, setNotifyChallenges] = useState(user.notify_challenges !== false);
  const [emailNotificationsEnabled, setEmailNotificationsEnabled] = useState(user.email_notifications_enabled);
  const [notificationsSaving, setNotificationsSaving] = useState(false);
  const [notificationsMessage, setNotificationsMessage] = useState<string | null>(null);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);

  // Email verification
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  // Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Delete account
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileSaving(true);
    setProfileError(null);
    setProfileMessage(null);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, avatar_url: avatarUrl || null, show_positions_publicly: showPositionsPublicly }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Save failed.');
      setProfileMessage('Saved.');
      router.refresh();
    } catch (err: any) {
      setProfileError(err.message ?? 'Save failed.');
    } finally {
      setProfileSaving(false);
    }
  }

  async function saveNotificationPreferences(e: React.FormEvent) {
    e.preventDefault();
    setNotificationsSaving(true);
    setNotificationsError(null);
    setNotificationsMessage(null);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notify_watchlist_moves: notifyWatchlistMoves,
          notify_new_artists: notifyNewArtists,
          notify_founding_believer: notifyFoundingBeliever,
          notify_portfolio_milestones: notifyPortfolioMilestones,
          notify_leaderboard_rank: notifyLeaderboardRank,
          notify_social: notifySocial,
          notify_challenges: notifyChallenges,
          email_notifications_enabled: emailNotificationsEnabled,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Save failed.');
      setNotificationsMessage('Saved.');
      router.refresh();
    } catch (err: any) {
      setNotificationsError(err.message ?? 'Save failed.');
    } finally {
      setNotificationsSaving(false);
    }
  }

  async function resendVerification() {
    setResending(true);
    setResendMessage(null);
    try {
      const res = await fetch('/api/auth/resend-verification', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not resend.');
      setResendMessage(data.delivered === false ? "We couldn't send the email just now. Please try again in a few minutes." : 'Verification email sent — check your inbox (and spam folder).');
    } catch (err: any) {
      setResendMessage(err.message ?? 'Could not resend.');
    } finally {
      setResending(false);
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordSaving(true);
    setPasswordError(null);
    setPasswordMessage(null);
    try {
      const res = await fetch('/api/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not change password.');
      setPasswordMessage('Password updated.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: any) {
      setPasswordError(err.message ?? 'Could not change password.');
    } finally {
      setPasswordSaving(false);
    }
  }

  async function deleteAccount() {
    setDeleting(true);
    try {
      const res = await fetch('/api/account', { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete account.');
      router.push('/login');
      router.refresh();
    } catch {
      setDeleting(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto space-y-6">
      <h1 className="text-xl font-semibold">Settings</h1>

      <form onSubmit={saveProfile} className="card space-y-3">
        <h2 className="font-semibold text-neutral-100">Profile</h2>
        <div className="flex items-center gap-3">
          {avatarUrl && !avatarFailed ? (
            // eslint-disable-next-line @next/next/no-img-element -- arbitrary user-entered URL, not a next/image candidate.
            <img src={avatarUrl} alt="" onError={() => setAvatarFailed(true)} className="w-12 h-12 rounded-full object-cover border border-neutral-700" />
          ) : (
            <div className="w-12 h-12 rounded-full flex items-center justify-center bg-neutral-800 border border-neutral-700 font-semibold text-neutral-300">
              {name.trim().charAt(0).toUpperCase() || '?'}
            </div>
          )}
          <div className="flex-1">
            <label className="label" htmlFor="settings-avatar">Avatar URL</label>
            <input id="settings-avatar" type="url" className="input" value={avatarUrl} onChange={(e) => { setAvatarUrl(e.target.value); setAvatarFailed(false); }} placeholder="https://…" />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="settings-name">Name</label>
          <input id="settings-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="text-sm text-neutral-400">
          Email: {user.email}{' '}
          {user.email_verified_at ? (
            <span className="text-green-400">— verified</span>
          ) : !emailEnabled ? null /* email isn't switched on yet: nothing to verify with, so no dead "resend" button */ : (
            <>
              <span className="text-amber-400">— not verified</span>{' '}
              <button type="button" onClick={resendVerification} disabled={resending} className="underline text-neutral-400">
                {resending ? 'Sending…' : 'Resend verification email'}
              </button>
            </>
          )}
        </div>
        {resendMessage && <p className="text-xs text-neutral-400">{resendMessage}</p>}
        <label className="flex items-start gap-2.5 text-sm text-neutral-300">
          <input
            type="checkbox"
            checked={showPositionsPublicly}
            onChange={(e) => setShowPositionsPublicly(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Show my current NEXT positions on my public Scout Profile
            <span className="block text-xs text-neutral-400 mt-0.5">
              Off by default. Your rank, return %, and Founding Believer history are always visible to other
              Scouts — this only controls whether your live holdings (shares, value, P&amp;L per artist) are too.
            </span>
          </span>
        </label>
        {profileError && <div className="text-sm text-red-300">{profileError}</div>}
        {profileMessage && <div className="text-sm text-green-400">{profileMessage}</div>}
        <button type="submit" className="btn btn-primary" disabled={profileSaving}>
          {profileSaving ? 'Saving…' : 'Save profile'}
        </button>
      </form>

      <form onSubmit={saveNotificationPreferences} className="card space-y-3">
        <h2 className="font-semibold text-neutral-100">Notifications</h2>
        <p className="text-xs text-neutral-400 -mt-1">
          What shows up in your notification bell. All on by default except email, which stays opt-in.
        </p>
        {[
          { label: 'Watchlist moves', hint: 'Score/Price jumps, Scout-vs-market gaps, trending today', checked: notifyWatchlistMoves, set: setNotifyWatchlistMoves },
          { label: 'New artists in your genres', hint: 'Genres you picked below, plus the ones you’ve backed the most', checked: notifyNewArtists, set: setNotifyNewArtists },
          { label: 'Founding Believer milestones', hint: 'An artist you backed early crosses a backer-count milestone', checked: notifyFoundingBeliever, set: setNotifyFoundingBeliever },
          { label: 'Portfolio milestones', hint: 'Your all-time return crosses a round number, up or down', checked: notifyPortfolioMilestones, set: setNotifyPortfolioMilestones },
          { label: 'Leaderboard rank changes', hint: 'Your all-time rank moves up or down this week', checked: notifyLeaderboardRank, set: setNotifyLeaderboardRank },
          { label: 'Leagues and artist updates', hint: 'Someone joins a league you run; an artist you back or watch posts an update', checked: notifySocial, set: setNotifySocial },
          { label: 'Weekly challenges', hint: 'Last week’s result, and a weekend note if you’re close to keeping a streak', checked: notifyChallenges, set: setNotifyChallenges },
        ].map((pref) => (
          <label key={pref.label} className="flex items-start gap-2.5 text-sm text-neutral-300">
            <input type="checkbox" checked={pref.checked} onChange={(e) => pref.set(e.target.checked)} className="mt-0.5" />
            <span>
              {pref.label}
              <span className="block text-xs text-neutral-400 mt-0.5">{pref.hint}</span>
            </span>
          </label>
        ))}
        <div className="pt-1" style={{ borderTop: '1px solid #333' }} />
        <label className="flex items-start gap-2.5 text-sm text-neutral-300">
          <input type="checkbox" checked={emailNotificationsEnabled} onChange={(e) => setEmailNotificationsEnabled(e.target.checked)} className="mt-0.5" />
          <span>
            Also email me
            <span className="block text-xs text-neutral-400 mt-0.5">
              A digest of what&apos;s new, sent next time you check your notifications — not a scheduled email.
            </span>
          </span>
        </label>
        {notificationsError && <div className="text-sm text-red-300">{notificationsError}</div>}
        {notificationsMessage && <div className="text-sm text-green-400">{notificationsMessage}</div>}
        <button type="submit" className="btn btn-primary" disabled={notificationsSaving}>
          {notificationsSaving ? 'Saving…' : 'Save notification preferences'}
        </button>
      </form>

      <GenrePrefsForm options={genreOptions} initial={genrePrefs} />

      <MutedArtistsCard initial={mutedArtists} />

      <form onSubmit={changePassword} className="card space-y-3">
        <h2 className="font-semibold text-neutral-100">Change password</h2>
        <div>
          <label className="label" htmlFor="settings-current-password">Current password</label>
          <input id="settings-current-password" type="password" className="input" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
        </div>
        <div>
          <label className="label" htmlFor="settings-new-password">New password</label>
          <input id="settings-new-password" type="password" className="input" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} required />
        </div>
        {passwordError && <div className="text-sm text-red-300">{passwordError}</div>}
        {passwordMessage && <div className="text-sm text-green-400">{passwordMessage}</div>}
        <button type="submit" className="btn btn-primary" disabled={passwordSaving}>
          {passwordSaving ? 'Saving…' : 'Change password'}
        </button>
      </form>

      <SessionsCard />

      <div className="card space-y-3" style={{ borderColor: 'var(--down, #f87171)' }}>
        <h2 className="font-semibold text-red-300">Delete account</h2>
        <p className="text-sm text-neutral-400">
          Permanently deletes your account, NEXT holdings, trade history, and Watchlist. This can't be undone.
        </p>
        {!confirmingDelete ? (
          <button type="button" className="btn" onClick={() => setConfirmingDelete(true)}>
            Delete my account
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button type="button" className="btn" style={{ color: '#f87171' }} onClick={deleteAccount} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Yes, permanently delete my account'}
            </button>
            <button type="button" className="btn" onClick={() => setConfirmingDelete(false)} disabled={deleting}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
