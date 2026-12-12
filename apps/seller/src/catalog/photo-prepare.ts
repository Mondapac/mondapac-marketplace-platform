// Shrinks a photo in the browser before it is sent (catalog slice 13). The server decodes and
// rewrites every upload anyway; this keeps the request small and drops the file's metadata
// (location, camera) on the seller's own device.

import { PHOTO_MAX_INPUT_BYTES } from './photo-limits.ts';
import { looksLikeHeic } from './photo-heic.ts';
import { keptRect, NO_EDIT, turnedSize, type PhotoEdit } from './photo-edit.ts';

// Files larger than PHOTO_MAX_INPUT_BYTES (25 MB) are not even decoded.
export { PHOTO_MAX_INPUT_BYTES };

/** The longest side sent, in pixels. */
export const PHOTO_MAX_SIDE = 2048;
const JPEG_QUALITY = 0.85;

export type PreparedPhoto =
  | { readonly kind: 'ready'; readonly data: string }
  | { readonly kind: 'refused'; readonly reason: 'too-large' | 'unreadable' | 'heic' };

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * The photo as base64 JPEG text, at most {@link PHOTO_MAX_SIDE} pixels on its longest side, turned
 * and trimmed as the seller chose (photo studio 4a; no `edit` leaves it as it is).
 */
export async function preparePhoto(file: File, edit: PhotoEdit = NO_EDIT): Promise<PreparedPhoto> {
  if (file.size > PHOTO_MAX_INPUT_BYTES) return { kind: 'refused', reason: 'too-large' };
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const kept = keptRect(bitmap.width, bitmap.height, edit);
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(kept.width, kept.height));
    const width = Math.max(1, Math.round(kept.width * scale));
    const height = Math.max(1, Math.round(kept.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) return { kind: 'refused', reason: 'unreadable' };
    // Transparent pixels become white, as the server does.
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    // Draw the whole photo turned, moved so the kept part lands on the canvas.
    const whole = turnedSize(bitmap.width, bitmap.height, edit.turns);
    context.scale(scale, scale);
    context.translate(-kept.x, -kept.y);
    if (edit.turns === 1) context.transform(0, 1, -1, 0, whole.width, 0);
    else if (edit.turns === 2) context.transform(-1, 0, 0, -1, whole.width, whole.height);
    else if (edit.turns === 3) context.transform(0, -1, 1, 0, 0, whole.height);
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    );
    if (blob === null) return { kind: 'refused', reason: 'unreadable' };
    return { kind: 'ready', data: toBase64(new Uint8Array(await blob.arrayBuffer())) };
  } catch {
    return { kind: 'refused', reason: (await looksLikeHeic(file)) ? 'heic' : 'unreadable' };
  }
}
