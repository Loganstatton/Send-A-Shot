import { Inter } from 'next/font/google';
import '@/app/next/next-theme.css';
import { getSessionUser } from '@/lib/auth';
import { getArtistsClaimedByUser } from '@/lib/db';
import { NEXT_STARTING_CREDITS_CENTS } from '@/lib/next-market';
import { getNotificationsForUser } from '@/lib/notifications';
import NextHeader from '@/components/next/NextHeader';
import NextOnboarding from '@/components/next/NextOnboarding';
import NextFooter from '@/components/next/NextFooter';
import MobileTabBar from '@/components/next/MobileTabBar';
import { ViewerProvider } from '@/lib/viewer-context';
import { getGenreOptions } from '@/lib/genre-prefs';
import AccountTypeChooser from '@/components/next/AccountTypeChooser';
import AccountStatusBanner from '@/components/next/AccountStatusBanner';
import { getClaimableArtists, getLatestApplicationForUser } from '@/lib/account-types';
import { canTrade } from '@/lib/trade-eligibility';

// Self-hosted via next/font (no runtime <link> tag, no layout shift).
// One family for everything — headings, text and numbers (tabular, so prices line up) — for a clean, fintech-app
// look. The three CSS variables the rest of NEXT uses all point at it.
const inter = Inter({ subsets: ['latin'], weight: ['400', '500', '600', '700', '800'], variable: '--font-inter' });

// NEXT's look and chrome (header, footer, first-visit onboarding): every /next/* page, plus the pages a player
// reaches from NEXT that live outside it — log in, sign up, password reset, email verification and Settings — so
// a player never lands in Scout's tool styling. `onboarding` is off on those, which a player passes through.
export default async function NextShell({ children, onboarding = true }: { children: React.ReactNode; onboarding?: boolean }) {
  // Signed-out visitors can browse Discover, artist pages, the leaderboard,
  // profiles and shared early-proof cards; every other NEXT page checks for
  // a session itself (requireUser) and sends them to log in.
  const user = await getSessionUser();
  const unreadNotifications = user ? (await getNotificationsForUser(user)).filter((n) => !n.read).length : 0;
  const hasClaimedArtist = user ? (await getArtistsClaimedByUser(user.id)).length > 0 : false;
  const isStaff = user?.role === 'internal' || user?.role === 'admin';
  // First: Trader, Artist or Scout (lib/account-types.ts). Staff are outside the account types.
  const choosing = onboarding && !!user && !isStaff && !user.account_type;
  // Then, for Traders only, the trading walkthrough.
  const showOnboarding = onboarding && !!user && !choosing && !user.next_onboarded_at && canTrade(user);
  const genreOptions = showOnboarding || choosing ? await getGenreOptions() : [];
  const claimable = choosing ? await getClaimableArtists() : [];
  const openApplication = user && !isStaff && (user.account_type === 'artist' || user.account_type === 'scout')
    && (user.account_status === 'pending' || user.account_status === 'rejected') ? await getLatestApplicationForUser(user.id) : undefined;

  return (
    <div
      className={`next-theme next-fullbleed ${inter.variable}`}
      style={{
        // The names the rest of NEXT uses (font-display, .num/font-mono, body) all resolve to Inter.
        ['--font-display' as string]: 'var(--font-inter), system-ui, sans-serif',
        ['--font-body' as string]: 'var(--font-inter), system-ui, sans-serif',
        ['--font-mono' as string]: 'var(--font-inter), system-ui, sans-serif',
        fontFamily: 'var(--font-body)',
        minHeight: '100vh',
        background:
          'radial-gradient(1100px 520px at 14% -8%, var(--ember-dim), transparent 60%),' +
          'radial-gradient(900px 460px at 96% 6%, oklch(70% 0.14 150 / 0.06), transparent 55%),' +
          'var(--bg)',
      }}
    >
      <a href="#main-content" className="skip-link">Skip to content</a>
      <NextHeader user={user} unreadNotifications={unreadNotifications} hasClaimedArtist={hasClaimedArtist} canTrade={!!user && canTrade(user)} />
      {choosing && <AccountTypeChooser genreOptions={genreOptions} artists={claimable} />}
      {showOnboarding && <NextOnboarding startingCreditsCents={NEXT_STARTING_CREDITS_CENTS} genreOptions={genreOptions} />}
      {user && openApplication && (user.account_status === 'pending' || user.account_status === 'rejected') && (
        <AccountStatusBanner kind={openApplication.kind} status={user.account_status} note={user.account_status === 'rejected' ? openApplication.review_note : null}
          code={openApplication.verification_code ?? null} verified={Boolean(openApplication.verified_at)} />
      )}
      <ViewerProvider guest={!user}>
        <main id="main-content" tabIndex={-1} className="max-w-[1280px] mx-auto px-5 sm:px-8 md:px-12 pt-5 pb-8 sm:py-14 outline-none">{children}</main>
      </ViewerProvider>
      <NextFooter signedIn={!!user} />
      {user && (
        <>
          {/* Room so the last of the page isn't under the phone's tab bar. */}
          <div className="lg:hidden h-[76px]" aria-hidden="true" />
          <MobileTabBar unreadNotifications={unreadNotifications} />
        </>
      )}
    </div>
  );
}
