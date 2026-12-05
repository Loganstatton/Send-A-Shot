import NextShell from '@/components/next/NextShell';

// Support is for players (and people who can't sign in), so it's in NEXT's look.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <NextShell onboarding={false}>{children}</NextShell>;
}
