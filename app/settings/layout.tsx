import NextShell from '@/components/next/NextShell';
import { getSessionUser } from '@/lib/auth';

// Players reach Settings from NEXT's menu, so they see it in NEXT's look; Scout staff keep Scout's.
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (user?.role === 'internal' || user?.role === 'admin') return children;
  return <NextShell onboarding={false}><div className="max-w-[720px] mx-auto">{children}</div></NextShell>;
}
