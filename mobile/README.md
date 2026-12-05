# NEXT for iPhone

The iPhone app is a native shell (Capacitor 9) around the NEXT website. It opens
`https://send-a-shot.onrender.com/next` in a full-screen web view, so every website deploy updates the app
too; no new App Store build is needed for normal changes. What the app adds on top of the website:

| | Where |
|---|---|
| Haptics when a buy goes through and when a Founding card is revealed | `lib/native-app.ts`, `components/TradePanel.tsx`, `components/next/FoundingReveal.tsx` |
| The native share sheet for every Share button | `lib/native-app.ts` (`installNativeShare`) |
| Push notifications: new comments, new followers, an artist buy-back | `lib/push.ts`, `/api/push/token`, `ios/App/App/AppDelegate.swift` |
| An offline screen with a Try again button | `www/offline.html` (`server.errorPath`) |
| Edge-to-edge layout around the notch and home indicator | `viewport-fit=cover` in `app/layout.tsx`; the bars pad with `env(safe-area-inset-*)` |
| Icon (1024×1024, no transparency) and launch screen | `ios/App/App/Assets.xcassets`, made from `resources/icon-square.svg` |

The website itself does nothing different in a normal browser: every app feature checks for `window.Capacitor`.

## What only you can do (Apple account steps)

1. **Join the Apple Developer Program** ($99/year) at developer.apple.com, as yourself or a company.
2. **Pick the bundle ID.** The project uses `com.sendashot.next`. If you want another, change `appId` in
   `capacitor.config.json` and `PRODUCT_BUNDLE_IDENTIFIER` in `ios/App/App.xcodeproj/project.pbxproj`
   *before* the first upload; it can't change afterwards.
3. **Create the app in App Store Connect** (My Apps → +) with that bundle ID, the name NEXT, and the
   listing from `docs/APP-STORE-SUBMISSION.md`.
4. **Make an App Store Connect API key** (Users and Access → Integrations → App Store Connect API, role
   *App Manager*). Add the four repository secrets listed at the top of `.github/workflows/ios.yml`.
5. **Push notifications:** in Certificates, IDs & Profiles → Keys, create a key with *Apple Push
   Notifications service*. On Render, add `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` (the bundle ID)
   and `APNS_KEY` (the .p8 file's contents). Until then the app works, just without pushes.
6. **Upload a build:** GitHub → Actions → *iOS app* → Run workflow → tick *upload*. It appears in
   TestFlight a few minutes later; install it on your phone through TestFlight and try it.
7. **Submit for review** in App Store Connect with the reviewer account (created on production at
   submission) and the notes from `docs/APP-STORE-SUBMISSION.md`.

## Working on it locally (Mac only)

```bash
cd mobile
npm install            # Node 24+
npx cap sync ios       # after changing capacitor.config.json or plugins
npx cap open ios       # opens Xcode; pick a simulator and Run
```

Every push that changes `mobile/` builds the app on GitHub's Mac runners (no signing) to check it still compiles.
