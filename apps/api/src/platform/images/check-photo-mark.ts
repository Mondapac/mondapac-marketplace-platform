import sharp from 'sharp';
import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { readMark, type MarkReading } from './invisible-mark';

/**
 * The most pixels a checked picture may have: the largest studio file (zoom) is 2048 x 2048, and
 * the mark is read only at the size it was made, so a bigger picture cannot carry one. The read
 * runs on the API event loop, so the cap also bounds its time.
 */
const MAX_CHECK_PIXELS = 2048 * 2048;

export type CheckPhotoRefusal =
  | 'file.unsupported-type'
  | 'file.too-many-pixels'
  | 'file.unreadable'
  /** Another check is running: one at a time on an API process. */
  | 'file.busy';

/**
 * JPEG, PNG, WebP or AVIF by signature: what the studio writes and what a browser saves of it
 * (the shop serves AVIF first). Anything else never reaches the decoder.
 */
export function checkableSignature(bytes: Buffer): boolean {
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp =
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  const brand = bytes.subarray(8, 12).toString('latin1');
  const avif =
    bytes.subarray(4, 8).toString('latin1') === 'ftyp' && (brand === 'avif' || brand === 'avis');
  return jpeg || png || webp || avif;
}

let checking = false;

/**
 * Reads the invisible mark (photo studio 3g) from a picture file someone found: decoded with the
 * same bounds as an upload (pixel limit, a damaged file fails, no animation), flattened on white,
 * at its own size (the mark is read only at the size it was made). Nothing is stored. One check
 * at a time per process; a second meanwhile is `file.busy`.
 */
export async function checkPhotoMark(
  bytes: Buffer,
): Promise<
  Result<
    MarkReading & { readonly width: number; readonly height: number },
    { code: CheckPhotoRefusal }
  >
> {
  if (!checkableSignature(bytes)) return err({ code: 'file.unsupported-type' });
  if (checking) return err({ code: 'file.busy' });
  checking = true;
  try {
    const image = sharp(bytes, {
      failOn: 'error',
      animated: false,
      limitInputPixels: MAX_CHECK_PIXELS,
    });
    // The header alone, without the pixel limit (which would refuse here before the size is
    // known): a picture too big is told apart from a damaged one.
    const meta = await sharp(bytes, { failOn: 'error', animated: false, limitInputPixels: false })
      .metadata()
      .catch(() => null);
    if (meta === null || meta.width === undefined || meta.height === undefined) {
      return err({ code: 'file.unreadable' });
    }
    if (meta.width * meta.height > MAX_CHECK_PIXELS) return err({ code: 'file.too-many-pixels' });
    if ((meta.pages ?? 1) > 1) return err({ code: 'file.unreadable' });
    const decoded = await image
      .flatten({ background: '#ffffff' })
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true })
      .catch(() => null);
    if (decoded === null || decoded.info.channels !== 3) return err({ code: 'file.unreadable' });
    const { data, info } = decoded;
    return ok({
      ...readMark(data, info.width, info.height),
      width: info.width,
      height: info.height,
    });
  } finally {
    checking = false;
  }
}
