'use client';
import { LocalDateTime } from '@/components/LocalTime';
import { useState } from 'react';
import SuspendButton from '@/components/SuspendButton';
import { formatCents } from '@/lib/format';
import { ACCOUNT_TYPE_LABELS, AccountType, ROLE_LABELS, ROLES, Role, User } from '@/lib/types';

const ROLE_BADGE_STYLE: Record<Role, React.CSSProperties> = {
  public: { background: 'var(--surface-2)', borderColor: 'var(--border)', color: 'var(--text-muted)' },
  internal: { background: 'var(--accent-dim)', borderColor: 'var(--accent-line)', color: 'var(--accent)' },
  admin: { background: 'oklch(70% 0.15 300 / 0.14)', borderColor: 'oklch(70% 0.15 300 / 0.4)', color: 'oklch(78% 0.12 300)' },
};

function UserRow({ user, currentAdminId, canEditCredits }: { user: User; currentAdminId: number; canEditCredits: boolean }) {
  const [role, setRole] = useState<Role>(user.role);
  const [saving, setSaving] = useState(false);
  const isSelf = user.id === currentAdminId;
  const [resetLink, setResetLink] = useState<string | null>(null);
  const [resetState, setResetState] = useState<'idle' | 'working' | 'copied' | 'error'>('idle');

  // A one-time reset link to hand to the player yourself (text, DM) — for when email isn't set up or didn't arrive.
  async function createResetLink() {
    if (!window.confirm(`Create a password-reset link for ${user.name}? Anyone with the link can set a new password for this account for the next 24 hours, so send it only to them.`)) return;
    setResetState('working');
    const res = await fetch(`/api/admin/users/${user.id}/reset-link`, { method: 'POST' });
    if (!res.ok) { setResetState('error'); return; }
    setResetLink((await res.json()).link); setResetState('idle');
  }
  async function copyLink() {
    if (!resetLink) return;
    try { await navigator.clipboard.writeText(resetLink); setResetState('copied'); } catch { setResetState('error'); }
  }

  // Trader / Artist / Scout (lib/account-types.ts): locked for the player, so this is the only way to fix a mistake.
  // Every change goes in the audit log with the before and after.
  const accountValue = (t?: AccountType | null, st?: string | null) => (t ? `${t}:${t === 'trader' ? 'approved' : st ?? 'approved'}` : '');
  const [account, setAccount] = useState(accountValue(user.account_type, user.account_status));
  async function changeAccount(next: string) {
    const [type, status] = next ? next.split(':') : [null, null];
    const label = type ? `${ACCOUNT_TYPE_LABELS[type as AccountType]}${status && status !== 'approved' ? ` (${status})` : ''}` : 'not chosen';
    if (!window.confirm(`Change ${user.name}'s account type to ${label}? Players can't change this themselves; the change is logged.`)) return;
    const previous = account;
    setAccount(next);
    setAccountError('');
    const res = await fetch(`/api/admin/users/${user.id}/account-type`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, status }) });
    if (!res.ok) {
      setAccount(previous);
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setAccountError(data.error ?? 'That didn’t work. Try again.');
    }
  }
  const [accountError, setAccountError] = useState('');

  // Only the owner sets Credits (lib/credit-adjust.ts); it goes through the ledger and the audit log.
  const [credits, setCredits] = useState(user.next_credits_cents);
  const [creditError, setCreditError] = useState('');
  async function editCredits() {
    const amount = window.prompt(`New Credit balance for ${user.name} (now ${formatCents(credits)}):`, (credits / 100).toFixed(2));
    if (amount === null) return;
    const reason = window.prompt('Why? (kept in the audit log)');
    if (reason === null) return;
    setCreditError('');
    const res = await fetch(`/api/admin/users/${user.id}/credits`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credits: amount, reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setCreditError(data.error ?? 'Failed — try again.'); return; }
    setCredits(data.afterCents);
  }

  async function handleChange(newRole: Role) {
    const previous = role;
    setRole(newRole);
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/users/${user.id}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole }),
      });
      if (!res.ok) setRole(previous);
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr data-user-id={user.id} style={{ borderTop: '1px solid var(--border-soft)' }}>
      <td className="py-2 pr-3">
        <div className="font-medium">{user.name}{isSelf && <span style={{ color: 'var(--text-faint)' }}> (you)</span>}</div>
        <div className="text-xs" style={{ color: 'var(--text-faint)' }}>{user.email}</div>
        {!isSelf && role === 'public' && <div className="mt-1"><SuspendButton userId={user.id} name={user.name} suspended={!!user.suspended_at} /></div>}
      </td>
      <td className="num py-2 pr-3 text-sm whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
        <LocalDateTime iso={user.created_at} dateOnly />
      </td>
      <td className="py-2 pr-3">
        <span className="badge" style={ROLE_BADGE_STYLE[role]}>{ROLE_LABELS[role]}</span>
      </td>
      <td className="py-2">
        <select
          className="input w-auto"
          value={role}
          disabled={saving || isSelf}
          onChange={(e) => handleChange(e.target.value as Role)}
        >
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
      </td>
      <td className="py-2 pl-3 text-sm whitespace-nowrap">
        <span className="num" data-testid="user-credits">{formatCents(credits)}</span>
        {canEditCredits && <button type="button" className="btn text-xs ml-2" onClick={editCredits} aria-label={`Edit Credits for ${user.name}`}>Edit</button>}
        {creditError && <div role="alert" className="text-xs" style={{ color: 'var(--down)' }}>{creditError}</div>}
        {accountError && <div role="alert" className="text-xs max-w-xs" style={{ color: 'var(--down)' }}>{accountError}</div>}
      </td>
      <td className="py-2 pl-3">
        <select className="input w-auto text-sm" value={account} onChange={(e) => changeAccount(e.target.value)} aria-label={`Account type for ${user.name}`}>
          <option value="">Not chosen</option>
          <option value="trader:approved">Trader</option>
          {(['artist', 'scout'] as const).flatMap((t) => (['approved', 'pending', 'rejected'] as const).map((st) => (
            <option key={`${t}:${st}`} value={`${t}:${st}`}>{ACCOUNT_TYPE_LABELS[t]}{st === 'approved' ? '' : ` (${st})`}</option>
          )))}
        </select>
      </td>
      <td className="py-2 pl-3 text-sm">
        {resetLink ? (
          <div className="flex flex-col gap-1 max-w-[260px]">
            <input className="input text-xs" readOnly value={resetLink} aria-label={`Password-reset link for ${user.name}`} onFocus={(e) => e.currentTarget.select()} />
            <span className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-faint)' }}>
              <button type="button" className="btn text-xs" onClick={copyLink}>{resetState === 'copied' ? 'Copied' : 'Copy'}</button>
              Works once, for 24 hours.
            </span>
          </div>
        ) : (
          <button type="button" className="btn text-xs" onClick={createResetLink} disabled={resetState === 'working'}>
            {resetState === 'working' ? 'Creating…' : resetState === 'error' ? 'Failed — try again' : 'Reset link'}
          </button>
        )}
      </td>
    </tr>
  );
}

export default function RoleManager({ users, currentAdminId, canEditCredits = false }: { users: User[]; currentAdminId: number; canEditCredits?: boolean }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm min-w-[1040px]">
        <thead className="text-left">
          <tr>
            <th className="font-normal pb-2" style={{ color: 'var(--text-faint)' }}>User</th>
            <th className="font-normal pb-2" style={{ color: 'var(--text-faint)' }}>Joined</th>
            <th className="font-normal pb-2" style={{ color: 'var(--text-faint)' }}>Role</th>
            <th className="font-normal pb-2" style={{ color: 'var(--text-faint)' }}>Change</th>
            <th className="font-normal pb-2 pl-3" style={{ color: 'var(--text-faint)' }}>Credits</th>
            <th className="font-normal pb-2 pl-3" style={{ color: 'var(--text-faint)' }}>Account type</th>
            <th className="font-normal pb-2 pl-3" style={{ color: 'var(--text-faint)' }}>Password</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => <UserRow key={u.id} user={u} currentAdminId={currentAdminId} canEditCredits={canEditCredits} />)}
        </tbody>
      </table>
    </div>
  );
}
