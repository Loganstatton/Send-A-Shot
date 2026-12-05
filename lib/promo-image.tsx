import { ImageResponse } from 'next/og';
import { lookup } from 'dns/promises';
import { readFile } from 'fs/promises';
import path from 'path';
import { isIP } from 'net';
import QRCode from 'qrcode';
import { FOUNDING_EDITION_SPOTS } from './artist-promo';
import { formatCents } from './format';
import { getImage, imageIdFromUrl } from './user-images';

// The 1080×1920 story image an Artist posts to send fans to their NEXT page (lib/artist-promo.ts): their photo,
// their name, the Founding Edition spots left, their price and a QR code for their link. Plain facts only — it's a
// free game with virtual Credits, and it says so.

const MAX_PHOTO_BYTES = 3_000_000;
const PRIVATE_V4 = [/^10\./, /^127\./, /^0\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];
const isPrivateAddress = (ip: string) => (isIP(ip) === 4 ? PRIVATE_V4.some((r) => r.test(ip)) : /^(::1|::|f[cd]|fe8|::ffff:)/i.test(ip));

// The artist's photo as a data URL, or null. The URL is whatever the artist entered, so only a public https image
// is fetched: no IP literals, no names that resolve to private addresses, no redirects, a size cap and a timeout.
export async function fetchPhotoDataUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  const uploaded = imageIdFromUrl(url);          // an Artist's uploaded photo (lib/user-images.ts): straight from the database
  if (uploaded != null) {
    const img = await getImage(uploaded);
    return img ? `data:${img.content_type};base64,${img.bytes.toString('base64')}` : null;
  }
  if (/^data:image\/(png|jpe?g);base64,/i.test(url)) return url.length < MAX_PHOTO_BYTES * 1.4 ? url : null;
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || isIP(u.hostname) || /^(localhost|.*\.(local|internal|localhost))$/i.test(u.hostname)) return null;
  try {
    const addrs = await lookup(u.hostname, { all: true });
    if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) return null;
    const res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(3000), cache: 'no-store' });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!res.ok || !['image/png', 'image/jpeg', 'image/jpg'].includes(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_PHOTO_BYTES) return null;
    return `data:${type === 'image/jpg' ? 'image/jpeg' : type};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

// NEXT's own type (both under the SIL Open Font License): Bricolage Grotesque for the wordmark and the name,
// Inter for the rest. Without them satori falls back to a single regular weight.
let fonts: Promise<{ name: string; data: Buffer; weight: 500 | 700 | 800; style: 'normal' }[]> | null = null;
function loadFonts() {
  const dir = path.join(process.cwd(), 'lib', 'og-fonts');
  fonts ??= Promise.all([
    readFile(path.join(dir, 'BricolageGrotesque-ExtraBold.ttf')).then((data) => ({ name: 'Display', data, weight: 800 as const, style: 'normal' as const })),
    readFile(path.join(dir, 'Inter-Medium.ttf')).then((data) => ({ name: 'Inter', data, weight: 500 as const, style: 'normal' as const })),
    readFile(path.join(dir, 'Inter-Bold.ttf')).then((data) => ({ name: 'Inter', data, weight: 700 as const, style: 'normal' as const })),
  ]);
  return fonts;
}

export async function renderPromoImage({ name, genre, priceCents, spotsLeft, link, photoDataUrl }: {
  name: string; genre?: string | null; priceCents: number; spotsLeft: number; link: string; photoDataUrl: string | null;
}): Promise<ImageResponse> {
  const qr = await QRCode.toDataURL(link, { margin: 1, width: 420, color: { dark: '#120b0a', light: '#f3f2ed' }, errorCorrectionLevel: 'M' });
  const nameSize = Math.max(76, Math.min(132, Math.floor(1700 / Math.max(name.length, 6))));
  const shortLink = link.replace(/^https?:\/\//, '').replace(/\?.*$/, '');
  const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '90px 80px 80px',
        background: 'radial-gradient(900px 700px at 50% 22%, rgba(253,104,68,0.32), transparent 65%), linear-gradient(180deg, #1d1311 0%, #120b0a 55%, #0c0807 100%)',
        color: '#F3F2ED', fontFamily: 'Inter', fontWeight: 500 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', fontFamily: 'Display', fontSize: 64, fontWeight: 800, letterSpacing: -1 }}>NEXT</div>
          <div style={{ display: 'flex', width: 18, height: 18, borderRadius: 9, background: '#FD6844', marginTop: 24, boxShadow: '0 0 28px #FD6844' }} />
        </div>
        <div style={{ display: 'flex', marginTop: 70, width: 520, height: 520, borderRadius: 48, border: '6px solid #FD6844', overflow: 'hidden',
          boxShadow: '0 0 90px rgba(253,104,68,0.45)', background: 'radial-gradient(circle at 64% 30%, #ffcf9e 0 14%, rgba(235,90,40,0.6) 17%, #1c0d0c 45%)',
          alignItems: 'center', justifyContent: 'center' }}>
          {photoDataUrl
            // eslint-disable-next-line @next/next/no-img-element -- satori renders plain <img>
            ? <img src={photoDataUrl} width={520} height={520} style={{ objectFit: 'cover' }} alt="" />
            : <div style={{ display: 'flex', fontFamily: 'Display', fontSize: 180, fontWeight: 800, color: '#F3F2ED' }}>{initials}</div>}
        </div>
        <div style={{ display: 'flex', marginTop: 64, fontSize: 30, letterSpacing: 8, color: '#FD6844', fontWeight: 700 }}>BACK ME ON NEXT</div>
        <div style={{ display: 'flex', marginTop: 14, fontFamily: 'Display', fontSize: nameSize, fontWeight: 800, letterSpacing: -1, textAlign: 'center' }}>{name}</div>
        {genre && <div style={{ display: 'flex', marginTop: 6, fontSize: 32, color: '#b0a69c' }}>{genre}</div>}
        <div style={{ display: 'flex', marginTop: 40, padding: '18px 34px', borderRadius: 999, border: '3px solid #ffc478', background: 'rgba(60,30,16,0.8)',
          fontSize: 34, fontWeight: 700, color: '#ffc478' }}>
          {spotsLeft > 0 ? `${spotsLeft} of ${FOUNDING_EDITION_SPOTS} Founding Edition spots left` : 'Founding Edition is full. Back me anyway!'}
        </div>
        <div style={{ display: 'flex', flex: 1 }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 44 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- satori renders plain <img> */}
          <img src={qr} width={300} height={300} style={{ borderRadius: 24 }} alt="" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', fontSize: 30, color: '#b0a69c' }}>Price right now</div>
            <div style={{ display: 'flex', fontFamily: 'Display', fontSize: 64, fontWeight: 800 }}>{formatCents(priceCents)}</div>
            <div style={{ display: 'flex', fontSize: 28, color: '#b0a69c', maxWidth: 420 }}>{shortLink}</div>
          </div>
        </div>
        <div style={{ display: 'flex', marginTop: 46, fontSize: 26, color: '#8f857b', textAlign: 'center' }}>
          A free game played with virtual Credits. No real money.
        </div>
      </div>
    ),
    { width: 1080, height: 1920, fonts: await loadFonts(), headers: { 'Cache-Control': 'public, max-age=300' } },
  );
}
