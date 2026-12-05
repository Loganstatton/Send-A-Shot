import { db } from './pg';
import { ipKey } from './login-guard';
import { logAdminAction } from './audit';

// The public Support page (/support): anyone can write to the team there, signed in or not, which matters most for
// people who can't sign in (forgotten password, suspended account) and for App Store review, which asks for a
// support page with a real way to get in touch. Messages land in Admin → Support and in the "Needs you" count.

import { SUPPORT_TOPICS, type SupportTopic } from './support-topics';
export { SUPPORT_TOPICS, type SupportTopic };

const MAX_PER_IP_PER_HOUR = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Result = { ok: true; id: number } | { ok: false; error: string; status: number };

export async function submitSupportRequest(input: {
  name: unknown; email: unknown; topic: unknown; message: unknown; userId: number | null; ip: string | null; website?: unknown;
}): Promise<Result> {
  // A hidden "website" field people never see: bots fill it in. Pretend it worked.
  if (typeof input.website === 'string' && input.website.trim()) return { ok: true, id: 0 };
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : '';
  const email = typeof input.email === 'string' ? input.email.trim().slice(0, 200) : '';
  const message = typeof input.message === 'string' ? input.message.trim().slice(0, 4000) : '';
  const topic = typeof input.topic === 'string' && input.topic in SUPPORT_TOPICS ? (input.topic as SupportTopic) : null;
  if (!name) return { ok: false, error: 'Add your name.', status: 400 };
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Add an email address we can reply to.', status: 400 };
  if (!topic) return { ok: false, error: 'Pick what it’s about.', status: 400 };
  if (message.length < 10) return { ok: false, error: 'Tell us a little more (at least 10 characters).', status: 400 };
  const ik = ipKey(input.ip);
  if (ik) {
    const since = new Date(Date.now() - 3_600_000).toISOString();
    const row = (await db.prepare('SELECT COUNT(*) AS c FROM support_requests WHERE ip_key = ? AND created_at >= ?').get(ik, since)) as { c: number };
    if (Number(row.c) >= MAX_PER_IP_PER_HOUR) return { ok: false, error: 'You’ve sent a few messages already — we’ll reply to those first. Try again in an hour.', status: 429 };
  }
  const info = await db.prepare('INSERT INTO support_requests (user_id, name, email, topic, message, ip_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(input.userId, name, email, topic, message, ik, new Date().toISOString());
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export type SupportRequest = {
  id: number; user_id: number | null; name: string; email: string; topic: SupportTopic; message: string;
  created_at: string; handled_at: string | null;
};

export async function getSupportRequests(opts: { open?: boolean } = {}): Promise<SupportRequest[]> {
  const rows = (await db.prepare(`
    SELECT id, user_id, name, email, topic, message, created_at, handled_at FROM support_requests
    ${opts.open ? 'WHERE handled_at IS NULL' : ''} ORDER BY (handled_at IS NULL) DESC, id DESC LIMIT 300
  `).all()) as SupportRequest[];
  return rows.map((r) => ({ ...r, id: Number(r.id), user_id: r.user_id == null ? null : Number(r.user_id) }));
}

export async function getOpenSupportCount(): Promise<number> {
  return Number(((await db.prepare('SELECT COUNT(*) AS c FROM support_requests WHERE handled_at IS NULL').get()) as { c: number }).c);
}

export async function setSupportHandled(adminId: number, id: number, handled: boolean): Promise<boolean> {
  const info = await db.prepare('UPDATE support_requests SET handled_at = ?, handled_by = ? WHERE id = ?')
    .run(handled ? new Date().toISOString() : null, handled ? adminId : null, id);
  if (info.changes > 0) await logAdminAction(adminId, handled ? 'support_handled' : 'support_reopened', { type: 'support_request', id });
  return info.changes > 0;
}
