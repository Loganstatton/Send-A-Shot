# Invite-only beta: 100 real players

## Before the first invite goes out (gates)

Don't invite anyone until all of these are true:

| # | Gate | How to check | Status |
|---|---|---|---|
| 1 | Site always on (no 1-minute wake-up) | Render → Send-A-Shot → Instance type = Starter | **Needs your approval ($7/mo)** |
| 2 | Health check on | Render → Settings → Health Check Path = `/api/health` | Your step (free); **not set yet** (checked 2 Dec 2026) |
| 3 | Email delivers | Admin → Email → "Send me a test email" arrives | Needs a domain + Resend key (docs/EMAIL-SETUP.md) |
| 4 | Password reset works end to end | Forgot password on a test account → link arrives → new password works | After gate 3. Until then: **Admin → Users → Reset link** makes a one-time link (24 h) to send a locked-out player yourself, and "Forgot password" says email isn't on yet instead of promising a link |
| 5 | Daily backups + encrypted off-site copy | GitHub → Actions → "Daily discovery scan" has a `database-backup-…` artifact | **Done**: verified 2026-11-12 |
| 6 | Backup key saved | `BACKUP_ENCRYPTION_KEY` (Render → Environment) copied into your password manager | Your step |
| 7 | Uptime alerts | UptimeRobot monitor on `/api/health` emails you | Your step (free), after gate 1 |
| 8 | Signup is invite-only | Render → Environment → `SIGNUP_MODE=invite`; Admin → Invites shows "Invite-only" | **Done** 3 Dec 2026 (signup without a code is refused) |
| 9 | Legal review of Terms/Privacy (at least age, privacy, virtual credits) | docs/LEGAL-REVIEW-PACKET.md | With counsel |
| 10 | NEXT lists emerging artists, not superstars | Admin → NEXT roster: established stars hidden; enough emerging artists listed (aim 30–60) | Hide the superstars in Admin → NEXT roster. Emerging artists: the daily YouTube scan puts candidates in Scout → New Candidates (from 3 Dec it also searches "official music video"/"official audio", for more real releases); a person listens, approves and rates each one |
| 11 | Out of search results during the beta | Every page has `noindex` (lift with `SITE_INDEXING=on` at public launch) | **Done** |
| 12 | A way to contact you | Privacy/Terms Contact section: the feedback form, plus `SUPPORT_EMAIL` once set in Render | Feedback form for now |

## Sending invites

1. **Admin → Invites → Create**: one code per person, labelled with who it's
   for (e.g. "Jordan K. — music club"). Up to 100 at a time.
2. Copy each link (`…/signup?invite=CODE`). The link fills the code in for
   them. Or **Download CSV** to mail-merge from a spreadsheet.
3. Each code works once. A code can be revoked while unused. Signups stop
   at 100 accounts (`BETA_USER_CAP`; change it in Render if you want a
   different size).
4. Invite in waves (e.g. 20, then 30, then 50) so problems surface with
   fewer people affected.

Suggested invite message:

> You're invited to the NEXT beta: a free game where you back emerging
> music artists early with virtual credits and see whose picks hold up.
> No real money, nothing to buy. Your personal invite (works once):
> <link>
> Tell us what's confusing: there's a feedback link at the bottom of every page.

## During the beta

- **Feedback:** players use "Send feedback (beta)" in the footer. Read it
  on Admin → Beta feedback. The **NEXT Pro survey** (/next/pro) collects
  what people would pay for. Nothing is for sale.
- **Health:** Admin → Errors (crashes), Admin → Email (failed emails),
  Admin → Sync health (daily jobs), plus UptimeRobot alerts.
- **Metrics** (Scout → Metrics): signups by source, daily/weekly active
  players, challenge participation, "understood the game" rate.
- **Account types:** every new player picks Trader, Artist or Scout once
  (locked). Review Artist and Scout applications in **Admin → Applications**
  — they can browse but never trade. Fix a wrong type in Admin → Users →
  Account type (logged). Approved Artists and Scouts post on their profile;
  reported posts and comments are in **Admin → Feed reports** (three reports
  hide one automatically).
- **Staff don't trade:** internal and admin accounts can't buy (they see
  artists before they're listed); only the owner (the email in
  `ADMIN_EMAILS`) can. The owner can set any player's Credits in Admin →
  Users → Credits → Edit; it needs a reason and is in the audit log, and
  goes through the ledger so reconciliation still balances.
- **Abuse limits:** 3 new accounts per network address a day; new accounts
  can buy up to 2,500 Credits of one artist a day for 3 days.

## What we're trying to learn (exit criteria)

| Question | Signal | Healthy |
|---|---|---|
| Do people understand it? | Feedback "understood: yes" | ≥ 70% |
| Do they come back? | Weekly active ÷ joined, week 3 | ≥ 30% |
| Do they discover artists? | Players who back ≥ 3 artists | ≥ 50% |
| Is it social? | Players in a league | ≥ 25% |
| Would anyone pay? | Pro survey "definitely/probably" at $7.99 | ≥ 15%, plus a clear top feature |
| Is it reliable? | Errors/day, failed emails, uptime | ~0 errors, 0 failed resets, ≥ 99.5% uptime |

## Keep intact

The stock-style artist trading (virtual credits, buy/sell, prices,
portfolio, leaderboards) is unchanged by the beta work. Invites only
affect who can create an account.
