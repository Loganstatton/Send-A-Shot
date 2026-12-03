import NextShell from '@/components/next/NextShell';

// The Terms and Privacy Policy are read by players, so they're in NEXT's look like the rest of what players see.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <NextShell onboarding={false}>{children}</NextShell>;
}
