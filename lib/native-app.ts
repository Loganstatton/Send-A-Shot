// The iPhone app (mobile/, Capacitor) is a native shell around this website: it opens NEXT in a web view and adds
// what a web page can't do on its own — haptics, the native share sheet, push notifications. The shell injects
// window.Capacitor; everything here checks for it and does nothing in a normal browser, so the website is unchanged.
// Browser-only module (no server imports).

type Plugin = Record<string, (...args: any[]) => Promise<any>> & { addListener?: (event: string, cb: (data: any) => void) => Promise<{ remove: () => void }> };
type CapacitorGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins?: Record<string, Plugin> };

function cap(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const c = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return c && c.isNativePlatform?.() ? c : null;
}
export const isNativeApp = () => cap() !== null;
export const nativePlatform = () => cap()?.getPlatform?.() ?? 'web';
const plugin = (name: string): Plugin | null => cap()?.Plugins?.[name] ?? null;

// A tap you can feel: 'light' for small things, 'success' for a buy going through or a card being revealed.
export async function haptic(kind: 'light' | 'medium' | 'heavy' | 'success' | 'warning' = 'light'): Promise<void> {
  const h = plugin('Haptics');
  try {
    if (h) {
      if (kind === 'success' || kind === 'warning') await h.notification({ type: kind.toUpperCase() });
      else await h.impact({ style: kind.toUpperCase() });
    } else if (typeof navigator !== 'undefined' && 'vibrate' in navigator && kind !== 'light') {
      navigator.vibrate?.(kind === 'success' ? [12, 40, 18] : 15);   // Android browsers; iOS Safari ignores it
    }
  } catch { /* haptics are a nicety */ }
}

// In the app, the page's own navigator.share calls go to the native share sheet (the web view's own support varies).
export function installNativeShare(): void {
  const s = plugin('Share');
  if (!s || typeof navigator === 'undefined') return;
  const native = async (data: ShareData) => { await s.share({ title: data.title, text: data.text, url: data.url, dialogTitle: data.title }); };
  try { Object.defineProperty(navigator, 'share', { value: native, configurable: true }); } catch { /* read-only: leave the web one */ }
}

// Push: asks once (after sign-in), then sends the device token to /api/push/token. Apple's notification permission
// prompt is the only prompt; saying no is remembered by iOS, and we don't ask again.
export async function registerForPush(): Promise<'granted' | 'denied' | 'unavailable'> {
  const p = plugin('PushNotifications');
  if (!p) return 'unavailable';
  try {
    let perm = await p.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await p.requestPermissions();
    if (perm.receive !== 'granted') return 'denied';
    await p.addListener?.('registration', (t: { value: string }) => {
      try { localStorage.setItem('next_push_token', t.value); } catch { /* ignore */ }
      fetch('/api/push/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t.value, platform: nativePlatform() }) }).catch(() => {});
    });
    // Tapping a notification opens the page it's about.
    await p.addListener?.('pushNotificationActionPerformed', (a: { notification?: { data?: { url?: string } } }) => {
      const url = a.notification?.data?.url;
      if (url && url.startsWith('/')) window.location.assign(url);
    });
    await p.register();
    return 'granted';
  } catch { return 'unavailable'; }
}

// Signing out in the app: this phone stops getting the account's notifications.
export async function forgetPushToken(): Promise<void> {
  let token: string | null = null;
  try { token = localStorage.getItem('next_push_token'); } catch { /* ignore */ }
  if (!token || !isNativeApp()) return;
  await fetch('/api/push/token', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => {});
}
