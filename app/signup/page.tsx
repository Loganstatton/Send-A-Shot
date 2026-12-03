import type { Metadata } from 'next';
import AuthForm from '@/components/AuthForm';
import { safeReturnPath } from '@/lib/return-path';
import { checkInvite, inviteOnly } from '@/lib/invites';

type Search = { next?: string; invite?: string };

// An invite link (/signup?invite=CODE) previews as an invitation when it's shared in a message.
export async function generateMetadata(props: { searchParams: Promise<Search> }): Promise<Metadata> {
  const { invite } = await props.searchParams;
  if (!invite) return { title: 'Sign up' };
  const title = "You're invited to the NEXT beta";
  const description = "A free game about spotting tomorrow's biggest artists first. Back emerging musicians with virtual credits; no real money, nothing to buy.";
  return {
    title: { absolute: title }, description,
    openGraph: { title, description, siteName: 'NEXT', type: 'website', images: [{ url: '/api/share-card?v=invite', width: 1200, height: 630, alt: title }] },
    twitter: { card: 'summary_large_image', title, description, images: ['/api/share-card?v=invite'] },
  };
}

export default async function SignupPage(props: { searchParams: Promise<Search> }) {
  const searchParams = await props.searchParams;
  const invite = typeof searchParams.invite === 'string' ? searchParams.invite.slice(0, 40) : '';
  // Say up front if an invite link can't be used (already used, revoked, beta full), rather than after the form.
  const status = invite && inviteOnly() ? await checkInvite(invite) : null;
  return (
    <div className="flex flex-col gap-5">
      {invite && (
        <section className="max-w-sm mx-auto w-full" aria-labelledby="invite-welcome">
          <p className="m-0 text-[12px] font-semibold tracking-[0.14em] uppercase" style={{ color: 'var(--ember)' }}>Private beta</p>
          <h1 id="invite-welcome" className="font-display font-bold text-[28px] leading-tight m-0 mt-1">You&apos;re invited to NEXT</h1>
          <p className="m-0 mt-2 text-sm" style={{ color: 'var(--text-muted)' }}>
            A free game about spotting tomorrow&apos;s biggest artists before everyone else.
          </p>
          <ul className="list-none p-0 m-0 mt-3 flex flex-col gap-1.5 text-sm">
            <li><strong>Listen</strong> <span style={{ color: 'var(--text-muted)' }}>to emerging musicians our Scouts have found.</span></li>
            <li><strong>Back</strong> <span style={{ color: 'var(--text-muted)' }}>the ones you believe in with $10,000 in free virtual credits.</span></li>
            <li><strong>Prove it</strong> <span style={{ color: 'var(--text-muted)' }}>with a permanent, dated record that you were early.</span></li>
          </ul>
          <p className="m-0 mt-3 text-xs" style={{ color: 'var(--text-faint)' }}>No real money, nothing to buy. Your invite works once.</p>
          {status && !status.ok && (
            <p role="alert" className="m-0 mt-3 text-sm rounded-lg border px-3 py-2" style={{ borderColor: 'var(--down)', color: 'var(--text)' }}>
              {status.error} If you already have an account, <a href="/login" className="underline">log in</a>; otherwise ask the person who invited you for a new link.
            </p>
          )}
        </section>
      )}
      <AuthForm
        mode="signup"
        inviteRequired={inviteOnly()}
        initialInviteCode={invite}
        returnTo={safeReturnPath(searchParams.next, '/next')}
      />
    </div>
  );
}
