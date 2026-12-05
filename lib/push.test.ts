import { describe, expect, it } from 'vitest';

const { createUser, db, deleteUser } = await import('./db');
const { savePushToken, removePushTokens, sendPush, pushConfigured } = await import('./push');

const tok = (c: string) => c.repeat(64);
describe('Push tokens (iPhone app)', () => {
  it('stores a real device token once per device, moves it to whoever signs in last, and forgets it with the account', async () => {
    const a = await createUser({ name: 'Push A', email: 'push-a@example.com', password_hash: 'h' });
    const b = await createUser({ name: 'Push B', email: 'push-b@example.com', password_hash: 'h' });
    expect(await savePushToken(a.id, 'not-a-token', 'ios')).toBe(false);
    expect(await savePushToken(a.id, tok('a'), 'windows')).toBe(false);
    expect(await savePushToken(a.id, tok('a'), 'ios')).toBe(true);
    expect(await savePushToken(a.id, tok('A'), 'ios')).toBe(true);               // same device, different case
    const owner = async () => (await db.prepare('SELECT user_id FROM push_tokens WHERE token = ?').get(tok('a'))) as { user_id: number } | undefined;
    expect(Number((await owner())!.user_id)).toBe(a.id);
    await savePushToken(b.id, tok('a'), 'ios');
    expect(Number((await owner())!.user_id)).toBe(b.id);
    await removePushTokens(b.id);
    expect(await owner()).toBeUndefined();
    await savePushToken(a.id, tok('b'), 'ios');
    await deleteUser(a.id);
    expect(await db.prepare('SELECT 1 FROM push_tokens WHERE token = ?').get(tok('b'))).toBeUndefined();
  });
  it('sends nothing (and doesn’t fail) until the Apple push key is set up', async () => {
    expect(pushConfigured()).toBe(false);
    expect(await sendPush(1, { title: 't', body: 'b' })).toBe(0);
  });
});
