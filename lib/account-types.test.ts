import { describe, expect, it } from 'vitest';

const { createArtist, createUser, db, executeTrade, getUserById } = await import('./db');
const {
  adminSetAccountType, applyForAccountType, chooseTrader, getApplication, getLatestApplicationForUser, reviewApplication,
  validateArtistApplication, validateScoutApplication,
} = await import('./account-types');
const { canTrade, tradeBlockedReason } = await import('./trade-eligibility');

let seq = 0;
const newPlayer = async (label: string) => {
  seq++;
  const u = await createUser({ name: `${label} ${seq}`, email: `acct-${label.toLowerCase()}-${seq}@example.com`, password_hash: 'h', accountType: null });
  await db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(new Date().toISOString(), u.id);
  return u;
};
const makeArtist = async (label: string) => {
  seq++;
  return createArtist({ name: `${label} ${seq}`, genre: 'Pop', music_talent: 7, growth_velocity: 7, engagement_quality: 7, original_song_response: 7,
    brand_personality: 7, content_consistency: 7, commercial_potential: 7, professionalism: 7 });
};
const adminUser = await createUser({ name: 'Admin', email: 'acct-admin@example.com', password_hash: 'h' });
await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminUser.id);
const admin = { id: adminUser.id, name: 'Admin' };
const artistAnswers = (over: Record<string, unknown> = {}) => ({
  stageName: 'Juno Test', artistId: null, genre: 'Pop', links: ['instagram.com/junotest'], bio: 'Songs about rain.',
  noAi: true, termsAccepted: true, ...over,
});
const scoutAnswers = (over: Record<string, unknown> = {}) => ({
  genres: ['Pop', 'R&B'], why: 'I run a playlist of unsigned artists and found three of last year’s breakouts early.',
  picks: [{ name: 'One', link: 'https://youtube.com/@one' }, { name: 'Two', link: 'soundcloud.com/two' }, { name: 'Three', link: 'https://open.spotify.com/artist/3' }],
  link: '', ...over,
});

describe('Account types — who can trade', () => {
  it('a new signup has no account type and cannot buy until they choose Trader', async () => {
    const u = await newPlayer('Undecided');
    const artist = await makeArtist('Gate');
    expect(u.account_type).toBeNull();
    const r = await executeTrade(u.id, artist.id, 'buy', 10_000);
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.error).toMatch(/Choose how you’ll use NEXT/);
    expect((await chooseTrader(u.id)).ok).toBe(true);
    expect((await executeTrade(u.id, artist.id, 'buy', 10_000)).ok).toBe(true);
  });

  it('existing accounts (and accounts made by scripts) are Traders', async () => {
    const u = await createUser({ name: 'Old Timer', email: `acct-old-${++seq}@example.com`, password_hash: 'h' });
    expect(u.account_type).toBe('trader');
    expect(u.account_status).toBe('approved');
    expect(canTrade(u)).toBe(true);
  });

  it('Artists and Scouts can never buy — pending, approved or rejected', async () => {
    const artist = await makeArtist('Insider');
    for (const kind of ['artist', 'scout'] as const) {
      const u = await newPlayer(`No${kind}`);
      const answers = kind === 'artist' ? (await validateArtistApplication(artistAnswers())) : validateScoutApplication(scoutAnswers(), ['Pop', 'R&B']);
      if (!answers.ok) throw new Error(answers.error);
      const applied = await applyForAccountType(u.id, kind, answers.value);
      expect(applied.ok).toBe(true);
      expect((await executeTrade(u.id, artist.id, 'buy', 10_000)).ok).toBe(false);
      await reviewApplication(applied.ok ? applied.applicationId : 0, 'approved', admin, { codeSeen: true });
      const approved = (await getUserById(u.id))!;
      expect(approved.account_status).toBe('approved');
      const r = await executeTrade(u.id, artist.id, 'buy', 10_000);
      expect(r.ok).toBe(false);
      expect(r.ok ? '' : r.error).toMatch(/accounts don’t trade on NEXT/);
      expect(tradeBlockedReason(approved)).not.toBeNull();
    }
  });

  it('staff can\'t buy — except the owner (ADMIN_EMAILS)', () => {
    const before = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = 'owner@example.com, other-owner@example.com';
    try {
      expect(canTrade({ role: 'admin', account_type: null, account_status: null, email: 'Owner@Example.com' })).toBe(true);
      expect(canTrade({ role: 'admin', account_type: 'trader', account_status: 'approved', email: 'second-admin@example.com' })).toBe(false);
      expect(canTrade({ role: 'internal', account_type: 'trader', account_status: 'approved', email: 'staff@example.com' })).toBe(false);
      expect(tradeBlockedReason({ role: 'internal', account_type: 'trader', account_status: 'approved', email: 'staff@example.com' })).toMatch(/Staff accounts/);
    } finally {
      process.env.ADMIN_EMAILS = before;
    }
  });

  it('a Trader an admin turns into an Artist can still sell what they hold, but not buy', async () => {
    const artist = await makeArtist('Converted');
    const u = await newPlayer('Converted');
    await chooseTrader(u.id);
    expect((await executeTrade(u.id, artist.id, 'buy', 20_000)).ok).toBe(true);
    const own = await makeArtist('ConvertedOwn');
    await db.prepare('UPDATE artists SET claimed_by_user_id = ? WHERE id = ?').run(u.id, own.id);   // their NEXT stock
    expect((await adminSetAccountType(u.id, 'artist', 'approved', admin)).ok).toBe(true);
    expect((await executeTrade(u.id, artist.id, 'buy', 1_000)).ok).toBe(false);
    expect((await executeTrade(u.id, artist.id, 'sell', 999_999_999)).ok).toBe(true);
  });
});

describe('Account types — locked once chosen', () => {
  it('a Trader cannot switch to Artist or Scout, or choose Trader again', async () => {
    const u = await newPlayer('Locked');
    expect((await chooseTrader(u.id)).ok).toBe(true);
    expect((await chooseTrader(u.id)).ok).toBe(false);
    const a = await validateArtistApplication(artistAnswers());
    if (!a.ok) throw new Error(a.error);
    expect((await applyForAccountType(u.id, 'artist', a.value)).ok).toBe(false);
    expect((await getUserById(u.id))!.account_type).toBe('trader');
  });

  it('an applicant cannot switch while pending, or apply twice', async () => {
    const u = await newPlayer('Pending');
    const s = validateScoutApplication(scoutAnswers(), ['Pop', 'R&B']);
    if (!s.ok) throw new Error(s.error);
    expect((await applyForAccountType(u.id, 'scout', s.value)).ok).toBe(true);
    expect((await chooseTrader(u.id)).ok).toBe(false);
    expect((await applyForAccountType(u.id, 'scout', s.value)).ok).toBe(false);
    expect((await getUserById(u.id))!.account_status).toBe('pending');
  });

  it('choosing twice at the same moment sets it exactly once', async () => {
    const u = await newPlayer('Racer');
    const s = validateScoutApplication(scoutAnswers(), ['Pop', 'R&B']);
    if (!s.ok) throw new Error(s.error);
    const results = await Promise.all([chooseTrader(u.id), applyForAccountType(u.id, 'scout', s.value), chooseTrader(u.id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const rows = (await db.prepare('SELECT COUNT(*) AS c FROM account_applications WHERE user_id = ?').get(u.id)) as { c: number };
    const final = (await getUserById(u.id))!;
    expect(Number(rows.c)).toBe(final.account_type === 'scout' ? 1 : 0);
  });

  it('a rejected applicant gets exactly one choice: become a Trader, which then locks', async () => {
    const u = await newPlayer('Rejected');
    const s = validateScoutApplication(scoutAnswers(), ['Pop', 'R&B']);
    if (!s.ok) throw new Error(s.error);
    const applied = await applyForAccountType(u.id, 'scout', s.value);
    const id = applied.ok ? applied.applicationId : 0;
    const reviewed = await reviewApplication(id, 'rejected', admin, { note: 'Need more detail on your picks.' });
    expect(reviewed.ok).toBe(true);
    expect((await getUserById(u.id))!.account_status).toBe('rejected');
    expect((await getLatestApplicationForUser(u.id))!.review_note).toBe('Need more detail on your picks.');
    expect((await reviewApplication(id, 'approved', admin)).ok).toBe(false);   // decided once
    expect((await chooseTrader(u.id)).ok).toBe(true);
    expect((await chooseTrader(u.id)).ok).toBe(false);
    const after = (await getUserById(u.id))!;
    expect(after.account_type).toBe('trader');
    expect(canTrade(after)).toBe(true);
  });

  it('an admin can’t make an approved Artist out of an account with no NEXT stock (that comes from an Artist application)', async () => {
    const u = await newPlayer('NoStock');
    await chooseTrader(u.id);
    const r = await adminSetAccountType(u.id, 'artist', 'approved', admin);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no NEXT stock/);
    expect((await getUserById(u.id))!.account_type).toBe('trader');
    // Pending or rejected is still fine (fixing an application's state), and so is "not chosen" to let them apply.
    expect((await adminSetAccountType(u.id, 'artist', 'pending', admin)).ok).toBe(true);
    expect((await adminSetAccountType(u.id, null, null, admin)).ok).toBe(true);
    expect((await getUserById(u.id))!.account_type).toBeNull();
  });

  it('an admin change is logged with before and after', async () => {
    const u = await newPlayer('AdminFix');
    await chooseTrader(u.id);
    await adminSetAccountType(u.id, 'scout', 'approved', admin);
    const row = (await db.prepare("SELECT detail FROM admin_audit_log WHERE action = 'account_type_changed' AND target_id = ? ORDER BY id DESC LIMIT 1").get(String(u.id))) as { detail: string };
    expect(row.detail).toBe('trader → scout');
  });
});

describe('Account types — Artist applications', () => {
  it('approving an Artist who picked their NEXT profile hands them that profile', async () => {
    const artist = await makeArtist('Claimable');
    const u = await newPlayer('RealArtist');
    const a = await validateArtistApplication(artistAnswers({ artistId: artist.id }));
    if (!a.ok) throw new Error(a.error);
    const applied = await applyForAccountType(u.id, 'artist', a.value);
    const id = applied.ok ? applied.applicationId : 0;
    expect((await reviewApplication(id, 'approved', admin, { codeSeen: true })).ok).toBe(true);
    const claimed = (await db.prepare('SELECT claimed_by_user_id FROM artists WHERE id = ?').get(artist.id)) as { claimed_by_user_id: number };
    expect(Number(claimed.claimed_by_user_id)).toBe(u.id);
    expect((await getApplication(id))!.artist_name).toBe(artist.name);
  });

  it('a profile that already belongs to someone can’t be picked or approved onto a second account', async () => {
    const artist = await makeArtist('Taken');
    const owner = await newPlayer('Owner');
    const a1 = await validateArtistApplication(artistAnswers({ artistId: artist.id }));
    if (!a1.ok) throw new Error(a1.error);
    const second = await newPlayer('Impostor');
    const app2 = await applyForAccountType(second.id, 'artist', a1.value);   // both applied before either approval
    const app1 = await applyForAccountType(owner.id, 'artist', a1.value);
    expect((await reviewApplication(app1.ok ? app1.applicationId : 0, 'approved', admin, { codeSeen: true })).ok).toBe(true);
    const r = await reviewApplication(app2.ok ? app2.applicationId : 0, 'approved', admin, { codeSeen: true });
    expect(r.ok).toBe(false);
    expect((await validateArtistApplication(artistAnswers({ artistId: artist.id }))).ok).toBe(false);
  });

  it('validation refuses missing or bad fields', async () => {
    expect((await validateArtistApplication(artistAnswers({ stageName: '' }))).ok).toBe(false);
    expect((await validateArtistApplication(artistAnswers({ links: [] }))).ok).toBe(false);
    expect((await validateArtistApplication(artistAnswers({ links: ['javascript:alert(1)'] }))).ok).toBe(false);
    const noTerms = await validateArtistApplication(artistAnswers({ termsAccepted: undefined }));
    expect(noTerms.ok ? '' : noTerms.error).toMatch(/Artist Terms/);
    expect((await validateArtistApplication(artistAnswers({ topSongUrl: 'not a link' }))).ok).toBe(false);
    expect((await validateArtistApplication(artistAnswers({ artistId: 99_999_999 }))).ok).toBe(false);
    const noConfirm = await validateArtistApplication(artistAnswers({ noAi: undefined }));
    expect(noConfirm.ok ? '' : noConfirm.error).toMatch(/not generated by AI/);
    const ok = await validateArtistApplication(artistAnswers());
    expect(ok.ok && ok.value.links[0]).toBe('https://instagram.com/junotest');
  });
});

describe('Account types — Scout applications', () => {
  it('needs offered genres, a real answer and exactly three different picks with links', () => {
    const opts = ['Pop', 'R&B'];
    expect(validateScoutApplication(scoutAnswers({ genres: [] }), opts).ok).toBe(false);
    expect(validateScoutApplication(scoutAnswers({ genres: ['Polka'] }), opts).ok).toBe(false);
    expect(validateScoutApplication(scoutAnswers({ why: 'I like music' }), opts).ok).toBe(false);
    expect(validateScoutApplication(scoutAnswers({ picks: scoutAnswers().picks.slice(0, 2) }), opts).ok).toBe(false);
    expect(validateScoutApplication(scoutAnswers({ picks: [{ name: 'A', link: 'x' }, { name: 'B', link: 'https://b.com' }, { name: 'C', link: 'https://c.com' }] }), opts).ok).toBe(false);
    expect(validateScoutApplication(scoutAnswers({ picks: [{ name: 'A', link: 'a.com' }, { name: 'a', link: 'b.com' }, { name: 'C', link: 'c.com' }] }), opts).ok).toBe(false);
    const ok = validateScoutApplication(scoutAnswers({ genres: ['pop'] }), opts);
    expect(ok.ok && ok.value.genres).toEqual(['Pop']);
  });
});
