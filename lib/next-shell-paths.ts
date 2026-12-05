// Pages that bring NEXT's own shell (components/next/NextShell.tsx: NEXT's header and its own <main>). The root frame
// (components/scout/AppFrame.tsx) and Scout's header (components/Header.tsx) both read this one list, so a new
// NEXT-styled page can't end up with Scout's header stacked on top, or two <main> landmarks.
export const NEXT_SHELL_PATHS = ['/next', '/login', '/signup', '/forgot-password', '/reset-password', '/verify-email', '/terms', '/privacy', '/support'];

export function isNextShellPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return NEXT_SHELL_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
