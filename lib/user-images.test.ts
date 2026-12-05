import { describe, expect, it } from 'vitest';
import sharp from 'sharp';

const { createUser } = await import('./db');
const { getImage, imageIdFromUrl, processUpload, saveImage } = await import('./user-images');

const png = async (w: number, h: number) => new Blob([new Uint8Array(await sharp({ create: { width: w, height: h, channels: 3, background: '#ff6644' } }).png().toBuffer())], { type: 'image/png' });

describe('Uploaded photos', () => {
  it('re-encodes any accepted image as a square JPEG with no metadata', async () => {
    // a JPEG carrying EXIF (including a GPS block) goes in…
    const withExif = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#3355aa' } })
      .jpeg().withExif({ IFD0: { Make: 'TestCam', Model: 'X1' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '42/1 20/1 0/1' } }).toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeTruthy();
    const r = await processUpload(new Blob([new Uint8Array(withExif)], { type: 'image/jpeg' }), 'avatar');
    if (!r.ok) throw new Error(r.error);
    const meta = await sharp(r.bytes).metadata();
    expect(meta.format).toBe('jpeg');
    expect([meta.width, meta.height]).toEqual([512, 512]);
    expect(meta.exif).toBeUndefined();                       // …and comes out with none
    const artist = await processUpload(await png(1200, 400), 'artist_photo');
    expect(artist.ok && artist.width).toBe(900);
  });
  it('refuses what isn’t a photo, an empty file or one over 8 MB', async () => {
    expect((await processUpload(null, 'avatar')).ok).toBe(false);
    expect((await processUpload(new Blob([]), 'avatar')).ok).toBe(false);
    expect((await processUpload(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }), 'avatar')).ok).toBe(false);
    expect((await processUpload(new Blob(['not an image at all'], { type: 'image/png' }), 'avatar')).ok).toBe(false);
    const big = await processUpload(new Blob([new Uint8Array(8 * 1024 * 1024 + 1)], { type: 'image/png' }), 'avatar');
    expect(big.ok ? 0 : big.status).toBe(413);
  });
  it('stores it, serves it by id, and replacing it deletes the old one', async () => {
    const u = await createUser({ name: 'Uploader', email: 'uploader@example.com', password_hash: 'h' });
    const a = await processUpload(await png(300, 300), 'avatar');
    if (!a.ok) throw new Error(a.error);
    const url1 = await saveImage(u.id, 'avatar', a);
    expect(url1).toMatch(/^\/api\/images\/\d+$/);
    expect((await getImage(imageIdFromUrl(url1)!))!.content_type).toBe('image/jpeg');
    const url2 = await saveImage(u.id, 'avatar', a, url1);
    expect(await getImage(imageIdFromUrl(url1)!)).toBeUndefined();
    expect(await getImage(imageIdFromUrl(url2)!)).toBeTruthy();
    expect(imageIdFromUrl('https://evil.example/api/images/3')).toBeNull();
    expect(imageIdFromUrl('/api/images/abc')).toBeNull();
  });
});
