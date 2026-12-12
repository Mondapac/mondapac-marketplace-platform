// HEIC and HEIF photos (photo studio 4d). iPhones and many Android phones save them. The browser
// opens one only if it can decode HEVC (Safari does; most others do not), and the server never
// sees one: the browser always sends a JPEG. When the browser cannot open the file, the seller is
// told how to get a JPEG instead of a vague "could not be read".

const HEIC_TYPES = new Set([
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
]);
const HEIC_EXTENSION = /\.(heic|heif|heics|heifs|hif)$/i;
// The brand after "ftyp" in the file's first bytes (ISO base media file format).
const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

/** True when the name or the declared type says HEIC/HEIF (Windows often declares no type at all). */
export const namedHeic = (file: File): boolean =>
  HEIC_TYPES.has(file.type.toLowerCase()) || HEIC_EXTENSION.test(file.name);

/** True when the file's own first bytes say HEIC/HEIF, whatever it is called. */
export async function sniffedHeic(file: File): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (head.length < 12) return false;
    const text = String.fromCharCode(...head.subarray(4, 12));
    return text.startsWith('ftyp') && HEIC_BRANDS.has(text.slice(4));
  } catch {
    return false;
  }
}

export async function looksLikeHeic(file: File): Promise<boolean> {
  return namedHeic(file) || (await sniffedHeic(file));
}
