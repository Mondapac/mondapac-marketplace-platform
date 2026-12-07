// The browser shrinks a photo before it is sent (reviews v2 phase 6): drawn on a canvas and saved
// again as a JPEG of at most 1600 px on its longest side. The new file holds no camera or location
// details (a canvas keeps none), and is far smaller than a phone photo. The API still checks,
// scans and writes the photo again itself: this only saves the buyer's data and time.

/** The longest side of the JPEG the browser sends, and the shortest side the API takes. */
export const SEND_LONGEST_SIDE = 1600;
export const MIN_LONGEST_SIDE = 320;
/** A file larger than this is not even opened (a phone photo is a few MB). */
export const MAX_PICKED_BYTES = 25 * 1024 * 1024;
const TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);
const QUALITY = 0.85;

export type ShrunkPhoto =
  | { readonly kind: 'ok'; readonly data: string; readonly preview: string }
  | {
      readonly kind: 'refused';
      readonly reason: 'type' | 'too-large' | 'too-small' | 'unreadable';
    };

/** The pixel size the photo is drawn at: the longest side at most {@link SEND_LONGEST_SIDE}. */
export function targetSize(width: number, height: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  const scale = longest > SEND_LONGEST_SIDE ? SEND_LONGEST_SIDE / longest : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      const comma = url.indexOf(',');
      if (comma < 0) reject(new Error('unreadable'));
      else resolve(url.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error('unreadable'));
    reader.readAsDataURL(blob);
  });
}

/** One picked file made ready to send: base64 of the new JPEG, and a local preview URL. */
export async function shrinkPhoto(file: File): Promise<ShrunkPhoto> {
  if (!TYPES.has(file.type)) return { kind: 'refused', reason: 'type' };
  if (file.size > MAX_PICKED_BYTES) return { kind: 'refused', reason: 'too-large' };
  let bitmap: ImageBitmap;
  try {
    // The photo is turned the way the camera held it, then drawn without its metadata.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return { kind: 'refused', reason: 'unreadable' };
  }
  try {
    if (Math.max(bitmap.width, bitmap.height) < MIN_LONGEST_SIDE) {
      return { kind: 'refused', reason: 'too-small' };
    }
    const size = targetSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (context === null) return { kind: 'refused', reason: 'unreadable' };
    // A transparent PNG gets a white page, not a black one.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', QUALITY),
    );
    if (blob === null) return { kind: 'refused', reason: 'unreadable' };
    return { kind: 'ok', data: await base64Of(blob), preview: URL.createObjectURL(blob) };
  } catch {
    return { kind: 'refused', reason: 'unreadable' };
  } finally {
    bitmap.close();
  }
}
