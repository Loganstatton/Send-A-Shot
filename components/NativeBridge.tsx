'use client';
import { useEffect } from 'react';
import { installNativeShare, isNativeApp, registerForPush } from '@/lib/native-app';

// Mounted once on every page. In the iPhone app (lib/native-app.ts) it marks the page as running in the app, routes
// sharing to the native share sheet and, once someone is signed in, sets up push notifications. In a browser: nothing.
export default function NativeBridge({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    if (!isNativeApp()) return;
    document.documentElement.dataset.native = '1';
    installNativeShare();
  }, []);
  useEffect(() => {
    if (!signedIn || !isNativeApp()) return;
    let asked = false;
    try { asked = localStorage.getItem('next_push_asked') === '1'; } catch { /* private mode */ }
    // Ask after the first sign-in, a moment after the page settles, not on a cold launch.
    const t = window.setTimeout(() => {
      registerForPush().finally(() => { try { localStorage.setItem('next_push_asked', '1'); } catch { /* ignore */ } });
    }, asked ? 0 : 4000);
    return () => window.clearTimeout(t);
  }, [signedIn]);
  return null;
}
