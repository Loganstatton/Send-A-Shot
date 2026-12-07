# NEXT on the App Store: submission kit

Everything App Store Connect asks for, ready to paste. Steps that need the Apple account are in
[mobile/README.md](../mobile/README.md). **Not legal advice.** The age-rating and "simulated gambling" answers
should go past counsel along with the [legal packet](LEGAL-REVIEW-PACKET.md).

Version 1.0 is the free game. Nothing is sold in the app: no Credit packs, no subscription, no paid contests.
Credit packs come later as in-app purchases, in a new version, after legal review.

## 1. App information

| Field | Value |
|---|---|
| Name (30 max) | **NEXT** (if it's taken: **NEXT: Music Scout Game**) |
| Subtitle (30 max) | **Back new artists. Prove it.** |
| Bundle ID | `com.sendashot.next` (change before the first upload if you want another; see mobile/README.md) |
| SKU | `next-ios-1` |
| Primary category | Games → Simulation |
| Secondary category | Music |
| Availability | United States only (NEXT lists US artists only, lib/us-only.ts) |
| Price | Free |
| Support URL | https://send-a-shot.onrender.com/support |
| Marketing URL | https://send-a-shot.onrender.com/next |
| Privacy Policy URL | https://send-a-shot.onrender.com/privacy |
| Terms (EULA) | Custom: https://send-a-shot.onrender.com/terms (its §5 is the zero-tolerance content policy App Review asks for) |
| Copyright | 2026 NEXT |

### Promotional text (170 max)

> Find tomorrow's biggest artists before everyone else. Back the ones you believe in with free virtual Credits, and get a dated Founding card that proves you were early.

### Description

> NEXT is a free game about spotting music's next big names first.
>
> LISTEN. Every artist on NEXT joined themselves. Play their music, read their story and follow them.
>
> BACK THEM. Start with free virtual Credits and back the artists you believe in. Prices move as players trade, live, so getting in early matters.
>
> PROVE IT. Be one of an artist's first ten backers and you get a numbered Founding card, a permanent, dated record that you found them first.
>
> COMPETE. Climb the weekly leaderboard, take on challenges, and start a private league with friends.
>
> FOR ARTISTS. Sign up as an artist, verify your account, and share your NEXT page with your fans. Your first ten backers get Founding Edition cards.
>
> NEXT is a game played with virtual Credits. Credits have no cash value, can't be bought, cashed out or transferred, and backing an artist gives no ownership of their music or earnings.

### Keywords (100 max, comma-separated, no spaces)

```
music,artists,discover,new music,scout,game,fantasy,stock,trading,emerging,indie,charts,fans,league
```
(99 characters.)

### What's New (version 1.0)

> The first version of NEXT for iPhone. Discover and back new artists, earn Founding cards, and get notified when someone comments on your posts or follows you.

## 2. Age rating questionnaire (suggested answers)

Apple's 2025 questionnaire. The suggested result is **13+**, which matches the Terms (13+).

| Question | Answer | Why |
|---|---|---|
| Violence (cartoon, realistic, graphic) | None | |
| Sexual content or nudity | None | Not allowed (Terms §5) |
| Profanity or crude humor | Infrequent/Mild | Players can write posts; ordinary swearing isn't filtered, slurs are |
| Alcohol, tobacco or drug use | None | |
| Mature or suggestive themes | None | |
| Horror/fear themes | None | |
| Medical/treatment information | None | |
| **Simulated gambling** | **None** (counsel to confirm) | No chance-based outcomes: no random rewards, no loot boxes, no wagers. Prices come from players' trades on a published formula, and Founding cards go to the first ten backers in order. Nothing has cash value |
| Contests | No | v1 has leaderboards and weekly challenges, no prizes. Prize contests come later and need this answer revisited |
| Unrestricted web access | No | The app opens NEXT only; outside links open in Safari |
| **User-generated content** | **Yes** | Posts, comments, Takes, profile photos and bios, league names. Filtered (lib/content-filter.ts), reportable, blockable, reviewed within 24 h, abusers suspended (lib/suspension.ts) |
| Messaging and chat | No | No private messages; comments are public |
| Advertising | No | |
| Parental controls | No | |
| Age assurance | No | Users confirm they're 13+ at sign-up (Terms §4) |

## 3. App Privacy ("nutrition label")

**Tracking:** No. No ad networks, no third-party analytics, no data shared with data brokers. No App Tracking
Transparency prompt is needed.

Data collected, all **linked to the user**, none **used for tracking**:

| Apple category | Data type | Purpose | Source in NEXT |
|---|---|---|---|
| Contact Info | Name | App Functionality | Display name |
| Contact Info | Email Address | App Functionality | Sign-in, password reset, optional digest |
| User Content | Photos or Videos | App Functionality | Profile and artist photos (re-encoded, metadata removed) |
| User Content | Other User Content | App Functionality | Posts, comments, Takes, bios, league names, reports, Support messages |
| User Content | Customer Support | App Functionality | Support page messages |
| Identifiers | User ID | App Functionality | Account ID |
| Usage Data | Product Interaction | Analytics, App Functionality | First-party usage events (analytics_events) |
| Diagnostics | Other Diagnostic Data | App Functionality | Error reports (error_reports) |

Not collected: location, contacts, health, financial info, purchases, browsing history, search history,
sensitive info, device ID for tracking. (A push token isn't a collected data type; the Privacy Policy covers it.)

## 4. App Review information

**Sign-in required:** Yes. The reviewer account is created on production at submission (Trader account with
the normal starting Credits; owner approved). Fill in its email and password here only, never in the repo.

**Notes for the reviewer** (paste, then add the account):

> NEXT is a free music-discovery game. Players use virtual Credits (no cash value; they can't be bought, sold, transferred or cashed out) to back emerging artists, and prices move with players' trades. Nothing is sold in this version.
>
> Every artist on NEXT signed up themselves, accepted our Artist Terms (https://send-a-shot.onrender.com/terms/artists) and verified their account by putting a code in their YouTube or Instagram bio.
>
> To try it: sign in with the account below, open Discover, pick an artist and tap Buy. The first ten backers of an artist get a numbered Founding card.
>
> User-generated content (guideline 1.2):
> • Text is filtered for slurs and harassment before it's posted.
> • Every post, comment, Take and profile has a ⋯ menu with Report and Block.
> • Reports reach our moderation queue and are acted on within 24 hours. Offending content is removed and the account is suspended.
> • The Terms (§5, "What you post") set zero tolerance for objectionable content and abusive users.
>
> Account deletion: Settings → Delete account (guideline 5.1.1(v)).
> Support: https://send-a-shot.onrender.com/support (works without signing in).
> Push notifications are optional; the app asks once, after sign-in.

**Contact:** the account holder's name, phone and email (entered in App Store Connect only).

## 5. Screenshots

Apple needs the 6.9-inch iPhone set: 1320×2868 portrait, 3 to 10 images. They're made from demo data on a
local server (no production data), at the real app size, by `scripts/app-store-screenshots.mjs`, and saved
in `docs/app-store/screenshots/`:

1. Discover: artists to back
2. An artist's page, with the price chart and Buy
3. The Founding card reveal
4. Portfolio
5. Leaderboard
6. A player profile with posts
7. Support and safety (report/block menu)

The app is iPhone-only (`TARGETED_DEVICE_FAMILY = 1`), so no iPad screenshots are needed.

## 6. Before pressing Submit

- [ ] Production deployed with the App Store changes, and the 14 scanned artists retired (holders paid back).
- [ ] "Only artists who join NEXT" turned on (Admin → NEXT roster).
- [x] Sign-ups open (`SIGNUP_MODE` not `invite`; set to `open` on 7 Dec 2026) so reviewers and new players can join without an invite.
- [ ] At least a handful of real artists listed, so Discover isn't empty for the reviewer.
- [ ] `SUPPORT_EMAIL` set on Render (optional: the Support page works without it).
- [ ] APNs key added on Render (optional for v1: without it, there are just no pushes).
- [ ] Reviewer account created on production; checked that it can sign in and buy.
- [ ] TestFlight build installed and tried on a real iPhone: sign in, buy, reveal, share, report, offline screen.
- [ ] Counsel has seen the age-rating answers and the Terms §5.
