import type { Metadata } from 'next';
import Link from 'next/link';
import SupportForm from '@/components/SupportForm';
import { getSessionUser } from '@/lib/auth';
import { supportEmail } from '@/lib/contact';

export const metadata: Metadata = {
  title: 'Help & support',
  description: 'Answers to common questions about NEXT, and a way to reach the team — even if you can’t sign in.',
};
export const dynamic = 'force-dynamic';

// The support page (App Store Connect's "Support URL"): common answers, then a contact form that works signed out.
const FAQ: { q: string; a: React.ReactNode }[] = [
  { q: 'What is NEXT?', a: <>A free game about spotting tomorrow&apos;s biggest artists first. You back emerging musicians with virtual Credits, and prices move as players trade. <Link href="/next/how-it-works" className="underline">How it works</Link>.</> },
  { q: 'Is any of this real money?', a: <>No. Credits are virtual: they can&apos;t be bought, cashed out or transferred, and backing an artist gives you no ownership of their music or earnings.</> },
  { q: 'I forgot my password', a: <>Use <Link href="/forgot-password" className="underline">Forgot password</Link> on the sign-in page. If the email doesn&apos;t arrive within a few minutes, check spam, then send us a message below with the email you signed up with.</> },
  { q: 'How do I report or block someone?', a: <>Open the menu (⋯) on their profile, post, comment or Take and choose <strong>Report</strong> or <strong>Block</strong>. Blocking hides them from you and you from them. We review every report within 24 hours (see <Link href="/terms#what-you-post" className="underline">what you can post</Link>).</> },
  { q: 'Why was my account suspended?', a: <>Accounts are suspended for breaking the <Link href="/terms#what-you-post" className="underline">content rules</Link>: slurs, harassment, threats, or abusing other players. If you think we got it wrong, send us a message below.</> },
  { q: 'I’m an artist. How do I get on NEXT?', a: <>Sign up and choose <strong>Artist</strong>. You&apos;ll get a short code to put in your YouTube or Instagram bio so we know the account is really yours; once a Scout approves you, your NEXT page goes live. See the <Link href="/terms/artists" className="underline">Artist Terms</Link>.</> },
  { q: 'How do I change my photo, name or bio?', a: <>Open your profile and choose <strong>Edit profile</strong>. Your name is in <Link href="/settings" className="underline">Settings</Link>.</> },
  { q: 'How do I delete my account?', a: <>Go to <Link href="/settings" className="underline">Settings</Link> and choose <strong>Delete account</strong>. It removes your account and your NEXT activity for good. Can&apos;t sign in? Message us below from the email you signed up with and we&apos;ll do it for you.</> },
];

export default async function SupportPage() {
  const user = await getSessionUser();
  const email = supportEmail();
  return (
    <div className="max-w-2xl mx-auto flex flex-col gap-6">
      <div>
        <h1 className="font-display font-bold text-[28px] leading-tight m-0">Help &amp; support</h1>
        <p className="m-0 mt-2 text-sm" style={{ color: 'var(--text-muted)' }}>Quick answers first. Still stuck? Write to us at the bottom: you don&apos;t need to be signed in.</p>
      </div>

      <section aria-labelledby="faq" className="card flex flex-col gap-1">
        <h2 id="faq" className="font-semibold text-lg m-0 mb-2">Common questions</h2>
        {FAQ.map((f) => (
          <details key={f.q} className="py-2" style={{ borderTop: '1px solid var(--border-soft)' }}>
            <summary className="cursor-pointer font-medium text-sm">{f.q}</summary>
            <p className="m-0 mt-2 text-sm" style={{ color: 'var(--text-muted)' }}>{f.a}</p>
          </details>
        ))}
      </section>

      <section aria-labelledby="contact-heading" id="contact" className="card flex flex-col gap-3 scroll-mt-24">
        <h2 id="contact-heading" className="font-semibold text-lg m-0">Contact us</h2>
        <p className="m-0 text-sm" style={{ color: 'var(--text-muted)' }}>
          We reply by email, usually within a day; reports about other players are reviewed within 24 hours.
          {email && <> You can also email <a href={`mailto:${email}`} className="underline">{email}</a>.</>}
        </p>
        <SupportForm name={user?.name ?? ''} email={user?.email ?? ''} />
      </section>

      <p className="m-0 text-xs" style={{ color: 'var(--text-faint)' }}>
        <Link href="/terms" className="underline">Terms</Link> · <Link href="/privacy" className="underline">Privacy</Link> · <Link href="/terms/artists" className="underline">Artist Terms</Link>
      </p>
    </div>
  );
}
