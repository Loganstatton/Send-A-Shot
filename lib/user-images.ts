import sharp from 'sharp';
import { db } from './pg';

// Photos people upload: a player's profile photo, or an Artist's photo for their NEXT page. Every upload is decoded
// and re-encoded here (sharp): turned upright, cropped square, resized, saved as JPEG with all metadata dropped
// (camera details, GPS location). Only the re-encoded copy is kept, in the database, served at /api/images/[id].
// Nothing else on the server ever reads the original bytes, so an image can't smuggle in anything but pixels.

export type ImagePurpose = 'avatar' | 'artist_photo';
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const SIZE: Record<ImagePurpose, number> = { avatar: 512, artist_photo: 900 };
const ACCEPTED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
export const IMAGE_URL_PREFIX = '/api/images/';

type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };

export async function processUpload(file: unknown, purpose: ImagePurpose): Promise<Result<{ bytes: Buffer; width: number; height: number }>> {
  if (!(file instanceof Blob)) return { ok: false, error: 'Choose a photo to upload.', status: 400 };
  if (file.size === 0) return { ok: false, error: 'That file is empty.', status: 400 };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'That photo is over 8 MB — pick a smaller one.', status: 413 };
  if (file.type && !ACCEPTED.has(file.type)) return { ok: false, error: 'Use a JPEG, PNG, WebP or GIF photo.', status: 415 };
  const size = SIZE[purpose];
  try {
    const input = Buffer.from(await file.arrayBuffer());
    const meta = await sharp(input, { limitInputPixels: 40_000_000, failOn: 'error' }).metadata();
    if (!meta.format || !['jpeg', 'png', 'webp', 'gif'].includes(meta.format)) return { ok: false, error: 'Use a JPEG, PNG, WebP or GIF photo.', status: 415 };
    const bytes = await sharp(input, { limitInputPixels: 40_000_000, pages: 1, failOn: 'error' })   // minor warnings (common in phone photos) are fine; broken files aren't
      .rotate()                                   // upright, from the EXIF orientation, before the EXIF is dropped
      .resize(size, size, { fit: 'cover', position: 'attention' })
      .flatten({ background: '#120b0a' })
      .jpeg({ quality: 84, mozjpeg: true })      // no withMetadata(): every tag, GPS included, is left out
      .toBuffer();
    return { ok: true, bytes, width: size, height: size };
  } catch {
    return { ok: false, error: 'We couldn’t read that photo — try a different one.', status: 415 };
  }
}

// Store a processed image and return its URL. `replaceUrl`: the image it replaces (an uploaded one of the same owner
// and purpose is deleted, so old photos don't pile up).
export async function saveImage(ownerId: number, purpose: ImagePurpose, img: { bytes: Buffer; width: number; height: number }, replaceUrl?: string | null): Promise<string> {
  const info = await db.prepare('INSERT INTO uploaded_images (owner_id, purpose, content_type, bytes, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(ownerId, purpose, 'image/jpeg', img.bytes, img.width, img.height, new Date().toISOString());
  const oldId = imageIdFromUrl(replaceUrl);
  if (oldId != null) await db.prepare('DELETE FROM uploaded_images WHERE id = ? AND owner_id = ? AND purpose = ?').run(oldId, ownerId, purpose);
  return `${IMAGE_URL_PREFIX}${info.lastInsertRowid}`;
}

export async function deleteImageByUrl(ownerId: number, url: string | null | undefined): Promise<void> {
  const id = imageIdFromUrl(url);
  if (id != null) await db.prepare('DELETE FROM uploaded_images WHERE id = ? AND owner_id = ?').run(id, ownerId);
}

export function imageIdFromUrl(url: string | null | undefined): number | null {
  if (!url || !url.startsWith(IMAGE_URL_PREFIX)) return null;
  const n = Number(url.slice(IMAGE_URL_PREFIX.length));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export async function getImage(id: number): Promise<{ bytes: Buffer; content_type: string } | undefined> {
  const row = (await db.prepare('SELECT bytes, content_type FROM uploaded_images WHERE id = ?').get(id)) as { bytes: Buffer; content_type: string } | undefined;
  return row && { bytes: Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes), content_type: row.content_type };
}
