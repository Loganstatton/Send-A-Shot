import { createSign } from 'node:crypto';
import http2 from 'node:http2';
import { db } from './pg';

// Push notifications to the iPhone app (mobile/; the app registers through lib/native-app.ts → /api/push/token).
// Sent straight to Apple (APNs) with a token-based key from the Apple Developer account. Until those settings exist
// (APNS_KEY_ID, APNS_TEAM_ID, APNS_KEY, APNS_BUNDLE_ID; APNS_ENV=sandbox for development builds), nothing is sent and
// nothing fails: in-app notifications work as before. Never throws, never slows the request that triggered it much.

const TOKEN_RE = /^[0-9a-f]{64,200}$/i;
const PLATFORMS = new Set(['ios', 'android']);

export async function savePushToken(userId: number, token: unknown, platform: unknown): Promise<boolean> {
  if (typeof token !== 'string' || !TOKEN_RE.test(token) || typeof platform !== 'string' || !PLATFORMS.has(platform)) return false;
  const now = new Date().toISOString();
  // A device belongs to whoever signed in on it last.
  await db.prepare(`INSERT INTO push_tokens (token, user_id, platform, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, last_seen_at = EXCLUDED.last_seen_at RETURNING token`)
    .run(token.toLowerCase(), userId, platform, now, now);
  return true;
}
export async function removePushTokens(userId: number, token?: string): Promise<void> {
  if (token) await db.prepare('DELETE FROM push_tokens WHERE user_id = ? AND token = ?').run(userId, token.toLowerCase());
  else await db.prepare('DELETE FROM push_tokens WHERE user_id = ?').run(userId);
}

function config() {
  const { APNS_KEY_ID, APNS_TEAM_ID, APNS_KEY, APNS_BUNDLE_ID, APNS_ENV } = process.env;
  if (!APNS_KEY_ID || !APNS_TEAM_ID || !APNS_KEY || !APNS_BUNDLE_ID) return null;
  return { keyId: APNS_KEY_ID, teamId: APNS_TEAM_ID, key: APNS_KEY.replace(/\\n/g, '\n'), bundleId: APNS_BUNDLE_ID,
    host: APNS_ENV === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com' };
}
export const pushConfigured = () => config() !== null;

// Apple's provider token: an ES256 JWT, valid up to an hour; reused for 50 minutes.
let cached: { jwt: string; at: number } | null = null;
function providerToken(c: NonNullable<ReturnType<typeof config>>): string {
  if (cached && Date.now() - cached.at < 50 * 60_000) return cached.jwt;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'ES256', kid: c.keyId })}.${b64({ iss: c.teamId, iat: Math.floor(Date.now() / 1000) })}`;
  const sig = createSign('SHA256').update(unsigned).sign({ key: c.key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  cached = { jwt: `${unsigned}.${sig}`, at: Date.now() };
  return cached.jwt;
}

export type PushMessage = { title: string; body: string; url?: string };

// Sends to every device of the player. Devices Apple says are gone are forgotten.
export async function sendPush(userId: number, msg: PushMessage): Promise<number> {
  const c = config();
  if (!c) return 0;
  const tokens = (await db.prepare("SELECT token FROM push_tokens WHERE user_id = ? AND platform = 'ios'").all(userId)) as { token: string }[];
  if (tokens.length === 0) return 0;
  let sent = 0;
  let session: http2.ClientHttp2Session | null = null;
  try {
    session = http2.connect(c.host);
    session.on('error', () => {});
    const payload = JSON.stringify({ aps: { alert: { title: msg.title.slice(0, 120), body: msg.body.slice(0, 400) }, sound: 'default' }, url: msg.url });
    for (const { token } of tokens) {
      const status = await new Promise<number>((resolve) => {
        const req = session!.request({
          ':method': 'POST', ':path': `/3/device/${token}`, authorization: `bearer ${providerToken(c)}`,
          'apns-topic': c.bundleId, 'apns-push-type': 'alert', 'content-type': 'application/json',
        });
        req.setTimeout(8000, () => { req.close(); resolve(0); });
        req.on('response', (h) => resolve(Number(h[':status'] ?? 0)));
        req.on('error', () => resolve(0));
        req.end(payload);
      });
      if (status === 200) sent++;
      else if (status === 410 || status === 400) await db.prepare('DELETE FROM push_tokens WHERE token = ?').run(token);
    }
  } catch (err) {
    console.error('[push] send failed', err);
  } finally {
    session?.close();
  }
  return sent;
}

// Fire and forget from a request: the push never holds up the response or breaks it.
export function pushLater(userId: number, msg: PushMessage): void {
  if (!pushConfigured()) return;
  void sendPush(userId, msg).catch(() => {});
}

// Social pushes (comments, follows) follow the player's "social" notification setting; account ones always go.
export function pushToPlayer(userId: number, kind: 'social' | 'account', msg: PushMessage): void {
  if (!pushConfigured()) return;
  void (async () => {
    if (kind === 'social') {
      const row = (await db.prepare('SELECT notify_social, suspended_at FROM users WHERE id = ?').get(userId)) as { notify_social: number | boolean | null; suspended_at: string | null } | undefined;
      if (!row || row.suspended_at || row.notify_social === 0 || row.notify_social === false) return;
    }
    await sendPush(userId, msg);
  })().catch(() => {});
}
