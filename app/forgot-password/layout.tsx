import NextShell from '@/components/next/NextShell';

// A player's way in and out of NEXT (log in, sign up, password reset, email verification) in NEXT's own look.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <NextShell onboarding={false}><div className="max-w-[440px] mx-auto">{children}</div></NextShell>;
}
