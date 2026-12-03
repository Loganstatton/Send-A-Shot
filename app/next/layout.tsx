import NextShell from '@/components/next/NextShell';

export default function NextLayout({ children }: { children: React.ReactNode }) {
  return <NextShell>{children}</NextShell>;
}
