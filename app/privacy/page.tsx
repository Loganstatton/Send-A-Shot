import ContactSection from '@/components/ContactSection';

export const metadata = { title: 'Privacy Policy' };

// A fixed revision date — change it whenever the text changes. (It used
// to print today's date, so it looked freshly updated every day.)
const LAST_UPDATED = 'December 5, 2026';

export default function PrivacyPage() {
  return (
    <div className="max-w-2xl mx-auto card space-y-4 text-sm leading-relaxed text-neutral-300">
      <h1 className="text-xl font-semibold text-neutral-100">Privacy Policy</h1>
      <p className="text-xs text-neutral-400">Last updated {LAST_UPDATED}.</p>

      <section className="space-y-2">
        <h2 className="font-semibold text-neutral-100">What we collect</h2>
        <p>When you create an account, we store your name, email address, and a securely hashed password (we never store your password in plain text). We also store your activity within the app — trades, Watchlist entries, balances, leagues you join, genres you pick, previews you play, and feedback or reports you send — so the product works.</p>
        <p>We record usage events (for example, which pages were opened) to understand what people use and improve NEXT. When you sign up we note which part of NEXT you signed up from (for example, a league invite) — not who shared it with you. The one exception is an artist&apos;s own NEXT link: if you open one, a cookie remembers which artist it was for 30 days, so that artist can see how many people their link brought in (visits, sign-ups and first backs) — only the numbers, never who you are. If you block someone, we keep a record of the block so it keeps working; they aren&apos;t told.</p>
        <p>To protect accounts from password guessing, we keep a short-lived record of login attempts. The email address and network address in it are stored only as one-way hashes and deleted after about a day.</p>
        <p>We keep a record of each email we send you (the kind of email, its subject, and whether it was delivered) for up to 90 days, so we can tell when account emails fail. If you joined with an invite code, we record which invite you used. If you answer the optional NEXT Pro survey, we store your answers with your account.</p>
        <p>If you apply for an Artist or Scout account, we store what you send us (for example your artist name, links, bio, genres and the artists you pick) and our decision. The note on how to verify you is seen only by our team; the rest is shown on your public profile once you&apos;re approved. We also keep a one-way hash of the network address each account was created from, for about a day, to limit how many accounts can be made at once.</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-neutral-100">How we use it</h2>
        <p>Your account information and activity are used to run NEXT: to keep you logged in, show your portfolio and trade history, rank the Leaderboard, and send account-related emails (like email verification and password resets). We don't sell your personal information.</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-neutral-100">Third-party services</h2>
        <p>We use third-party services to power parts of the app: our hosting and database provider (Render, in the United States); an email delivery provider (Resend) that receives your email address and the message in order to deliver account emails; and free public sources of artist data such as Wikidata and Wikimedia Commons. These services process only the data needed for their function.</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-neutral-100">YouTube API Services</h2>
        <p>NEXT uses YouTube API Services to show official artist videos and to help discover artists. By using this feature of NEXT, you are also bound by the <a href="https://www.youtube.com/t/terms" className="underline" target="_blank" rel="noreferrer">YouTube Terms of Service</a>. Google's use of information it receives is governed by the <a href="https://policies.google.com/privacy" className="underline" target="_blank" rel="noreferrer">Google Privacy Policy</a>.</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-neutral-100">What's public</h2>
        <p>Your display name, your public profile (Founding Believer records, track record, discovery reputation, Leaderboard standing) and the proof pages you share are visible to anyone, including people who aren&apos;t signed in. Your positions are shown only if you turn that on in Settings. League standings are visible only to that league&apos;s members. Your profile photo and bio, the posts on your profile and anyone else&apos;s, the comments you leave on them, and follower and following counts are public too; which posts you like and whom you follow are not listed anywhere. Your email address is never shown publicly. A photo you upload is re-saved on our side as a plain image, with its hidden details (such as the camera and where it was taken) removed, and stored in our database; removing it or deleting your account deletes it.</p>
        <p>When you report something or someone, we keep the report (who sent it, what it was about and the reason you gave) so our team can review it. Whom you block is seen only by you. If you use the NEXT iPhone app and allow notifications, we keep your device’s notification address (from Apple) so we can send them; signing out or deleting your account removes it, and you can turn notifications off in your phone’s Settings. Messages you send from the Support page (your name, email and message) are kept so we can reply and are seen only by our team. If we suspend an account for breaking the <a href="/terms#what-you-post" className="underline">content rules</a>, we keep a note of why, seen only by our team.</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-neutral-100">Your data, your control</h2>
        <p>You can edit your name and avatar at any time from Settings. You can permanently delete your account and its associated NEXT activity (holdings, trade history, Watchlist, email records and survey answers) from Settings as well — this can't be undone.</p>
        <p>We back up the database daily so data can be recovered after a failure. Backups are kept for about two weeks inside our database, and an encrypted copy is kept off-site for 30 days; a deleted account disappears from backups as they age out.</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-neutral-100">Changes to this policy</h2>
        <p>NEXT is in active development, and this policy may be updated as the product changes. We'll keep this page current — check the "last updated" date above.</p>
      </section>

      <ContactSection />

      <p className="text-xs text-neutral-400">See also our <a href="/terms" className="underline">Terms of Service</a>.</p>
    </div>
  );
}
