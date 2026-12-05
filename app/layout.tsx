import { Inter } from 'next/font/google';
import './globals.css';
import AppFrame from '@/components/scout/AppFrame';
import { getSessionUser } from '@/lib/auth';
import { getScoutCounts } from '@/lib/staff-counts';
import type { Metadata, Viewport } from 'next';
import NativeBridge from '@/components/NativeBridge';

// Scout's typography — Inter for text and numbers alike (tabular digits, see
// .num in globals.css), the same family NEXT uses.
// Scoped to the body's CSS vars, so /next's own next/font vars (set on its
// own nested wrapper in app/next/layout.tsx) still take precedence there.
const sans = Inter({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-scout-sans' });

// viewport-fit=cover lets pages draw to the screen edges on phones with a notch or home indicator; the bars that sit
// there pad themselves with env(safe-area-inset-*). The iPhone app (mobile/) relies on it.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#140c0b' };

export const metadata: Metadata = {
  // Makes relative preview-image paths (e.g. an early-proof card) absolute
  // in link previews, which messaging apps and social sites require.
  metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3000'),
  // Kept out of search results during the invite-only beta (set SITE_INDEXING=on at public launch). A "noindex"
  // tag, not a robots.txt block, so link previews (shared early-proof cards) still work.
  robots: process.env.SITE_INDEXING === 'on' ? undefined : { index: false, follow: false },
  // What a shared NEXT link shows in messages and social apps. Pages with their own preview (an artist, an
  // early-proof card, an invite) override it.
  openGraph: {
    siteName: 'NEXT', type: 'website', title: "NEXT — Discover tomorrow's biggest artists",
    description: 'Back emerging musicians with free virtual credits and prove you found them first. No real money, nothing to buy.',
    images: [{ url: '/api/share-card', width: 1200, height: 630, alt: "NEXT — Discover tomorrow's biggest artists. Prove you found them first." }],
  },
  twitter: { card: 'summary_large_image', images: ['/api/share-card'] },
  title: {
    default: "NEXT — Discover tomorrow's biggest artists",
    template: '%s · NEXT',
  },
  description: "Discover tomorrow's biggest artists and prove you found them first. Back emerging musicians with free virtual credits, compete with other music scouts, and earn a permanent record of your early calls.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  const isInternal = user?.role === 'internal' || user?.role === 'admin';
  const isAdmin = user?.role === 'admin';
  const counts = await getScoutCounts(user);   // SCOUT's badges (components/scout/ScoutShell.tsx)
  return (
    <html lang="en">
      <body className={sans.variable}>
        <AppFrame user={user} counts={counts}>{children}</AppFrame>
        <NativeBridge signedIn={!!user} />
      </body>
    </html>
  );
}
