import { db } from './pg';
import { logAdminAction } from './audit';
import { addLogEntry, getArtist, type Actor } from './db';
import type { AccountStatus, AccountType } from './types';
import { ACCOUNT_TYPE_LABELS } from './types';

// Every player is exactly one of three account types, chosen once at onboarding and then locked:
//
//   Trader  backs artists with virtual Credits. Active straight away.
//   Artist  has their own profile on NEXT. Needs approval. Never trades.
//   Scout   finds and rates artists. Needs approval. Never trades.
//
// Artists and Scouts can't trade, so nobody can rate or be an artist and also profit from the price. An
// applicant can browse while they wait; if they're turned down they get one choice: become a Trader (which
// locks too). Only an admin can change an account's type after that, and every change is in the audit log.
// Staff (internal/admin roles) are outside this: their tools and trading are unchanged.

export const ACCOUNT_TYPES: AccountType[] = ['trader', 'artist', 'scout'];
export const SCOUT_PICKS = 3;
export const MAX_SCOUT_GENRES = 6;
const MAX_LINKS = 4;

export type ArtistApplicationAnswers = {
  stageName: string;
  artistId: number | null;     // their existing NEXT profile, if they picked one
  genre: string;
  links: string[];             // where they post their music (at least one)
  bio: string;
  verification: string;        // how staff can confirm it's really them
};
export type ScoutApplicationAnswers = {
  genres: string[];
  why: string;
  picks: { name: string; link: string }[];
  link: string | null;         // optional: their own page, playlist, blog…
};
export type AccountApplication = {
  id: number;
  user_id: number;
  user_name?: string;
  user_email?: string;
  kind: 'artist' | 'scout';
  status: AccountStatus;
  answers: ArtistApplicationAnswers | ScoutApplicationAnswers;
  artist_id: number | null;
  artist_name?: string | null;
  created_at: string;
  reviewed_by: number | null;
  reviewer_name?: string | null;
  reviewed_at: string | null;
  review_note: string | null;
};

export { canTrade, tradeBlockedReason } from './trade-eligibility';

// --- validating an application -----------------------------------------------------------------------------------
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+\n/g, '\n').slice(0, max + 1) : '');
function cleanUrl(v: unknown): string | null {
  const s = clean(v, 300);
  if (!s || s.length > 300) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export async function validateArtistApplication(input: unknown): Promise<Result<ArtistApplicationAnswers>> {
  const i = (input ?? {}) as Record<string, unknown>;
  const stageName = clean(i.stageName, 80);
  if (!stageName) return { ok: false, error: 'Enter your artist name.' };
  if (stageName.length > 80) return { ok: false, error: 'Keep your artist name under 80 characters.' };
  let artistId: number | null = null;
  if (i.artistId != null && i.artistId !== '') {
    artistId = Number(i.artistId);
    if (!Number.isInteger(artistId) || artistId <= 0) return { ok: false, error: 'Pick your profile from the list, or leave it blank.' };
    const artist = await getArtist(artistId);
    if (!artist) return { ok: false, error: 'That artist profile doesn’t exist.' };
    if (artist.claimed_by_user_id != null) return { ok: false, error: 'That profile already belongs to an account. Contact us if it’s yours.' };
  }
  const genre = clean(i.genre, 40);
  if (genre.length > 40) return { ok: false, error: 'Keep the genre short.' };
  const rawLinks = Array.isArray(i.links) ? i.links.filter((l) => typeof l === 'string' && l.trim()) : [];
  if (rawLinks.length === 0) return { ok: false, error: 'Add at least one link to your music or socials.' };
  if (rawLinks.length > MAX_LINKS) return { ok: false, error: `Add up to ${MAX_LINKS} links.` };
  const links: string[] = [];
  for (const l of rawLinks) {
    const u = cleanUrl(l);
    if (!u) return { ok: false, error: `“${String(l).slice(0, 60)}” isn’t a valid link.` };
    links.push(u);
  }
  const bio = clean(i.bio, 500);
  if (bio.length > 500) return { ok: false, error: 'Keep your bio under 500 characters.' };
  const verification = clean(i.verification, 500);
  if (verification.length < 10) return { ok: false, error: 'Tell us how we can confirm it’s really you (for example, a DM from your official account).' };
  if (verification.length > 500) return { ok: false, error: 'Keep that under 500 characters.' };
  return { ok: true, value: { stageName, artistId, genre, links, bio, verification } };
}

export function validateScoutApplication(input: unknown, genreOptions: string[]): Result<ScoutApplicationAnswers> {
  const i = (input ?? {}) as Record<string, unknown>;
  const offered = new Map(genreOptions.map((g) => [g.toLowerCase(), g]));
  const genres = [...new Set((Array.isArray(i.genres) ? i.genres : []).map((g) => offered.get(String(g).toLowerCase())).filter(Boolean) as string[])];
  if (genres.length === 0) return { ok: false, error: 'Pick at least one genre you know well.' };
  if (genres.length > MAX_SCOUT_GENRES) return { ok: false, error: `Pick up to ${MAX_SCOUT_GENRES} genres.` };
  const why = clean(i.why, 1000);
  if (why.length < 40) return { ok: false, error: 'Tell us a bit more about why you’d be a good Scout (at least 40 characters).' };
  if (why.length > 1000) return { ok: false, error: 'Keep it under 1,000 characters.' };
  const rawPicks = Array.isArray(i.picks) ? i.picks : [];
  if (rawPicks.length !== SCOUT_PICKS) return { ok: false, error: `Name ${SCOUT_PICKS} emerging artists you’d put on NEXT.` };
  const picks: { name: string; link: string }[] = [];
  for (const [n, p] of rawPicks.entries()) {
    const pr = (p ?? {}) as Record<string, unknown>;
    const name = clean(pr.name, 80);
    if (!name || name.length > 80) return { ok: false, error: `Artist ${n + 1}: enter their name.` };
    const link = cleanUrl(pr.link);
    if (!link) return { ok: false, error: `Artist ${n + 1}: add a link to their music.` };
    picks.push({ name, link });
  }
  if (new Set(picks.map((p) => p.name.toLowerCase())).size !== picks.length) return { ok: false, error: 'Pick three different artists.' };
  let link: string | null = null;
  if (typeof i.link === 'string' && i.link.trim()) {
    link = cleanUrl(i.link);
    if (!link) return { ok: false, error: 'Your own link isn’t valid — fix it or leave it blank.' };
  }
  return { ok: true, value: { genres, why, picks, link } };
}

// --- choosing (the player) -----------------------------------------------------------------------------------------
// Each of these changes the account only if the choice is still open, in one statement, so two tabs (or a replayed
// request) can never set it twice.
export async function chooseTrader(userId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = new Date().toISOString();
  const r = await db.prepare(`
    UPDATE users SET account_type = 'trader', account_status = 'approved', account_type_set_at = ?
    WHERE id = ? AND (account_type IS NULL OR (account_type IN ('artist', 'scout') AND account_status = 'rejected'))
  `).run(now, userId);
  if (r.changes === 0) return { ok: false, error: 'Your account type is already set and can’t be changed.' };
  return { ok: true };
}

export async function applyForAccountType(
  userId: number, kind: 'artist' | 'scout', answers: ArtistApplicationAnswers | ScoutApplicationAnswers,
): Promise<{ ok: true; applicationId: number } | { ok: false; error: string }> {
  return await db.transaction(async () => {
    const now = new Date().toISOString();
    const r = await db.prepare(`
      UPDATE users SET account_type = ?, account_status = 'pending', account_type_set_at = ? WHERE id = ? AND account_type IS NULL
    `).run(kind, now, userId);
    if (r.changes === 0) return { ok: false as const, error: 'Your account type is already set and can’t be changed.' };
    const artistId = kind === 'artist' ? (answers as ArtistApplicationAnswers).artistId : null;
    const info = await db.prepare(`
      INSERT INTO account_applications (user_id, kind, status, answers_json, artist_id, created_at) VALUES (?, ?, 'pending', ?, ?, ?)
    `).run(userId, kind, JSON.stringify(answers), artistId, now);
    return { ok: true as const, applicationId: info.lastInsertRowid as number };
  });
}

// --- reading ---------------------------------------------------------------------------------------------------------
const APPLICATION_SELECT = `
  SELECT a.*, u.name AS user_name, u.email AS user_email, r.name AS reviewer_name, ar.name AS artist_name
  FROM account_applications a
  JOIN users u ON u.id = a.user_id
  LEFT JOIN users r ON r.id = a.reviewed_by
  LEFT JOIN artists ar ON ar.id = a.artist_id`;
type Row = Omit<AccountApplication, 'answers'> & { answers_json: string };
const toApplication = ({ answers_json, ...row }: Row): AccountApplication => ({
  ...row, id: Number(row.id), user_id: Number(row.user_id), artist_id: row.artist_id == null ? null : Number(row.artist_id),
  answers: JSON.parse(answers_json),
});

export async function getApplication(id: number): Promise<AccountApplication | undefined> {
  const row = (await db.prepare(`${APPLICATION_SELECT} WHERE a.id = ?`).get(id)) as Row | undefined;
  return row && toApplication(row);
}
export async function getPendingApplications(): Promise<AccountApplication[]> {
  return ((await db.prepare(`${APPLICATION_SELECT} WHERE a.status = 'pending' ORDER BY a.created_at ASC, a.id ASC`).all()) as Row[]).map(toApplication);
}
export async function getRecentlyReviewedApplications(limit = 30): Promise<AccountApplication[]> {
  return ((await db.prepare(`${APPLICATION_SELECT} WHERE a.status <> 'pending' ORDER BY a.reviewed_at DESC, a.id DESC LIMIT ?`).all(limit)) as Row[]).map(toApplication);
}
export async function getPendingApplicationCount(): Promise<number> {
  return Number(((await db.prepare("SELECT COUNT(*) AS c FROM account_applications WHERE status = 'pending'").get()) as { c: number }).c);
}
export async function getLatestApplicationForUser(userId: number): Promise<AccountApplication | undefined> {
  const row = (await db.prepare(`${APPLICATION_SELECT} WHERE a.user_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 1`).get(userId)) as Row | undefined;
  return row && toApplication(row);
}
// What a public profile shows for an approved Artist or Scout (never the verification note or email).
export async function getApprovedProfileAnswers(userId: number): Promise<AccountApplication | undefined> {
  const row = (await db.prepare(`${APPLICATION_SELECT} WHERE a.user_id = ? AND a.status = 'approved' ORDER BY a.reviewed_at DESC LIMIT 1`).get(userId)) as Row | undefined;
  return row && toApplication(row);
}

// --- reviewing (staff) ---------------------------------------------------------------------------------------------
// Approving an Artist who picked their existing NEXT profile also hands them that profile (the same as an
// approved profile claim). Staff can also link a different profile, or none: an Artist account works without
// being listed for trading.
export async function reviewApplication(
  id: number, decision: 'approved' | 'rejected', actor: Actor, opts: { note?: string; artistId?: number | null } = {},
): Promise<{ ok: true; application: AccountApplication } | { ok: false; error: string }> {
  const result = await db.transaction(async () => {
    const app = (await db.prepare('SELECT * FROM account_applications WHERE id = ? FOR UPDATE').get(id)) as Row | undefined;
    if (!app) return { ok: false as const, error: 'Application not found.' };
    if (app.status !== 'pending') return { ok: false as const, error: 'That application has already been reviewed.' };
    const user = (await db.prepare('SELECT id, account_type, account_status FROM users WHERE id = ? FOR UPDATE').get(app.user_id)) as
      { id: number; account_type: string | null; account_status: string | null } | undefined;
    if (!user) return { ok: false as const, error: 'That account no longer exists.' };
    const now = new Date().toISOString();
    const note = (opts.note ?? '').trim().slice(0, 500) || null;
    let artistId = opts.artistId === undefined ? (app.artist_id == null ? null : Number(app.artist_id)) : opts.artistId;

    if (decision === 'approved' && app.kind === 'artist' && artistId != null) {
      const artist = (await db.prepare('SELECT id, name, claimed_by_user_id FROM artists WHERE id = ? FOR UPDATE').get(artistId)) as
        { id: number; name: string; claimed_by_user_id: number | null } | undefined;
      if (!artist) return { ok: false as const, error: 'That artist profile no longer exists.' };
      if (artist.claimed_by_user_id != null && Number(artist.claimed_by_user_id) !== Number(app.user_id)) {
        return { ok: false as const, error: `${artist.name} already belongs to another account.` };
      }
      await db.prepare('UPDATE artists SET claimed_by_user_id = ?, updated_at = ? WHERE id = ?').run(app.user_id, now, artistId);
    }
    if (decision === 'rejected') artistId = app.artist_id == null ? null : Number(app.artist_id);

    await db.prepare('UPDATE account_applications SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?, artist_id = ? WHERE id = ?')
      .run(decision, actor.id, now, note, artistId, id);
    // Only if the account is still waiting on THIS application (an admin may have changed it meanwhile).
    if (user.account_type === app.kind && user.account_status === 'pending') {
      await db.prepare('UPDATE users SET account_status = ? WHERE id = ?').run(decision, app.user_id);
    }
    return { ok: true as const, kind: app.kind, userId: Number(app.user_id), artistId };
  });
  if (!result.ok) return result;
  const label = ACCOUNT_TYPE_LABELS[result.kind];
  await logAdminAction(actor.id, `account_application_${decision}`, { type: 'user', id: result.userId },
    `${label} application #${id} ${decision}${result.artistId ? ` (artist #${result.artistId})` : ''}${opts.note ? `: ${opts.note.slice(0, 200)}` : ''}`);
  if (decision === 'approved' && result.artistId) {
    await addLogEntry(result.artistId, { type: 'claim', message: `Artist account approved for user #${result.userId}; this profile is now theirs.` }, actor);
  }
  return { ok: true, application: (await getApplication(id))! };
}

// An admin fixing a mistake: the only way to change a type once chosen. Logged with the before and after.
export async function adminSetAccountType(
  userId: number, type: AccountType | null, status: AccountStatus | null, actor: Actor,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (type !== null && !ACCOUNT_TYPES.includes(type)) return { ok: false, error: 'Unknown account type.' };
  if (type === null) status = null;
  else if (type === 'trader') status = 'approved';
  else if (!status || !['approved', 'pending', 'rejected'].includes(status)) return { ok: false, error: 'Choose a status.' };
  const before = (await db.prepare('SELECT account_type, account_status FROM users WHERE id = ?').get(userId)) as
    { account_type: string | null; account_status: string | null } | undefined;
  if (!before) return { ok: false, error: 'User not found.' };
  await db.prepare('UPDATE users SET account_type = ?, account_status = ?, account_type_set_at = ? WHERE id = ?')
    .run(type, status, new Date().toISOString(), userId);
  const fmt = (t: string | null, s: string | null) => (t ? `${t}${s && s !== 'approved' ? ` (${s})` : ''}` : 'not chosen');
  await logAdminAction(actor.id, 'account_type_changed', { type: 'user', id: userId },
    `${fmt(before.account_type, before.account_status)} → ${fmt(type, status)}`);
  return { ok: true };
}

// Artist profiles a new Artist can pick as theirs: on NEXT and not yet anyone's.
export async function getClaimableArtists(): Promise<{ id: number; name: string }[]> {
  return ((await db.prepare("SELECT id, name FROM artists WHERE claimed_by_user_id IS NULL AND stage != 'passed' ORDER BY name ASC").all()) as { id: number; name: string }[])
    .map((a) => ({ id: Number(a.id), name: a.name }));
}
