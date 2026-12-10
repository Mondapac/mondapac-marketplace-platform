import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import sharp from 'sharp';

/** The warnings of the photo studio's quality control (design section 5; Q4). */
export const QUALITY_FLAGS = ['small', 'blurry', 'dark', 'bright', 'cut-off', 'duplicate'] as const;
export type QualityFlag = (typeof QUALITY_FLAGS)[number];

/** A photo whose longest side is under this is refused when the studio is on (Q4). */
export const REFUSE_BELOW_PX = 500;
/** A photo whose longest side is under this gets the `small` warning (Q4). */
export const WARN_BELOW_PX = 1000;
/** Two photos whose fingerprints differ in at most this many of 64 bits are the same picture. */
export const DUPLICATE_MAX_DISTANCE = 4;

const WORK_SIDE = 512;
/** Laplacian variance of the 512 px grey copy under which a photo reads as blurred. */
const BLUR_BELOW = 20;
const DARK_MEAN_BELOW = 55;
const BRIGHT_MEAN_ABOVE = 235;
/** A side of the frame counts as touched by the product when this share of it is not background. */
const EDGE_CONTACT_SHARE = 0.25;
/** The check needs a plain background: the corners must agree, and most of the border be that colour. */
const PLAIN_CORNER_SPREAD = 18;
const PLAIN_BORDER_SHARE = 0.55;

export interface QualityMetrics {
  readonly longestSide: number;
  readonly laplacianVariance: number;
  readonly meanLuma: number;
  /** How the edge check went: `plain` (judged) or `skipped:busy-background`. */
  readonly edgeCheck: string;
}

export interface QualityAssessment {
  readonly flags: readonly QualityFlag[];
  readonly metrics: QualityMetrics;
  /** The 64-bit difference hash, 8 bytes. */
  readonly dhash: Buffer;
}

/** The number of differing bits of two 8-byte fingerprints. */
export function hammingDistance(a: Uint8Array, b: Uint8Array): number {
  let bits = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    let x = (a[i] ?? 0) ^ (b[i] ?? 0);
    while (x !== 0) {
      bits += x & 1;
      x >>= 1;
    }
  }
  return bits;
}

/**
 * Quality control of a photo (phase 1c), from the private master, with no AI and no mask: size,
 * blur (variance of the Laplacian of a 512 px grey copy), too dark or burnt-out (mean brightness),
 * the product touching the frame (only judged on a plain background; with a mask in phase 2 it is
 * judged on the mask) and a 64-bit difference hash for finding the same picture twice. Never
 * changes the photo: the flags are warnings the seller sees. `duplicate` is added by the caller
 * that knows the product's other photos.
 */
export async function assessQuality(
  master: Buffer,
): Promise<Result<QualityAssessment, { readonly code: 'quality.unreadable' }>> {
  try {
    const source = sharp(master, {
      failOn: 'error',
      animated: false,
      limitInputPixels: 4096 * 4096,
    });
    const meta = await source.metadata();
    const longestSide = Math.max(meta.width ?? 0, meta.height ?? 0);
    const { data, info } = await source
      .clone()
      .flatten({ background: '#ffffff' })
      .resize({ width: WORK_SIDE, height: WORK_SIDE, fit: 'inside', withoutEnlargement: false })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const flags: QualityFlag[] = [];
    if (longestSide < WARN_BELOW_PX) flags.push('small');

    // Blur: variance of the 4-neighbour Laplacian.
    let sum = 0;
    let sumSquares = 0;
    let count = 0;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x;
        const laplacian =
          4 * data[i]! - data[i - 1]! - data[i + 1]! - data[i - width]! - data[i + width]!;
        sum += laplacian;
        sumSquares += laplacian * laplacian;
        count += 1;
      }
    }
    const mean = count === 0 ? 0 : sum / count;
    const laplacianVariance = count === 0 ? 0 : sumSquares / count - mean * mean;
    if (laplacianVariance < BLUR_BELOW) flags.push('blurry');

    // Brightness.
    let total = 0;
    let veryLight = 0;
    let notLight = 0;
    let veryDark = 0;
    for (const value of data) {
      total += value;
      if (value >= 250) veryLight += 1;
      if (value < 180) notLight += 1;
      if (value < 40) veryDark += 1;
    }
    const pixels = data.length;
    const meanLuma = total / pixels;
    if (meanLuma < DARK_MEAN_BELOW || veryDark / pixels > 0.6) flags.push('dark');
    // A white background is normal: burnt out means light everywhere, with no darker product.
    if (meanLuma > BRIGHT_MEAN_ABOVE && veryLight / pixels > 0.7 && notLight / pixels < 0.03) {
      flags.push('bright');
    }

    // The product against the frame, on a plain background only.
    const edge = edgeContact(data, width, height);
    if (edge === 'touching') flags.push('cut-off');

    const tiny = await sharp(data, { raw: { width, height, channels: 1 } })
      .resize({ width: 9, height: 8, fit: 'fill', kernel: 'lanczos3' })
      // sharp writes a one-channel raw input back as three channels; one is picked so the 72
      // bytes read below are the 9 x 8 grey values (found with the phase 2e cutout fix).
      .extractChannel(0)
      .raw()
      .toBuffer();
    const dhash = Buffer.alloc(8);
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        if (tiny[row * 9 + col]! > tiny[row * 9 + col + 1]!) {
          dhash[row] = (dhash[row]! | (1 << (7 - col))) & 0xff;
        }
      }
    }
    return ok({
      flags,
      metrics: {
        longestSide,
        laplacianVariance: Math.round(laplacianVariance * 10) / 10,
        meanLuma: Math.round(meanLuma * 10) / 10,
        edgeCheck: edge === 'busy' ? 'skipped:busy-background' : 'plain',
      },
      dhash,
    });
  } catch {
    return err({ code: 'quality.unreadable' });
  }
}

/** `touching` when the product reaches the frame, `clear` when it does not, `busy` when not judged. */
function edgeContact(
  data: Uint8Array,
  width: number,
  height: number,
): 'touching' | 'clear' | 'busy' {
  const patch = Math.max(2, Math.floor(Math.min(width, height) * 0.04));
  const corner = (x0: number, y0: number): number => {
    const values: number[] = [];
    for (let y = y0; y < y0 + patch; y += 1) {
      for (let x = x0; x < x0 + patch; x += 1) values.push(data[y * width + x]!);
    }
    values.sort((a, b) => a - b);
    return values[values.length >> 1]!;
  };
  const corners = [
    corner(0, 0),
    corner(width - patch, 0),
    corner(0, height - patch),
    corner(width - patch, height - patch),
  ];
  if (Math.max(...corners) - Math.min(...corners) > PLAIN_CORNER_SPREAD) return 'busy';
  const background = corners.reduce((a, b) => a + b, 0) / corners.length;
  const differs = (value: number): boolean => Math.abs(value - background) > 40;
  const ring = Math.max(2, Math.floor(Math.min(width, height) * 0.02));
  const side = (cells: readonly number[]): number =>
    cells.filter((index) => differs(data[index]!)).length / cells.length;
  const top: number[] = [];
  const bottom: number[] = [];
  const left: number[] = [];
  const right: number[] = [];
  for (let k = 0; k < ring; k += 1) {
    for (let x = 0; x < width; x += 1) {
      top.push(k * width + x);
      bottom.push((height - 1 - k) * width + x);
    }
    for (let y = 0; y < height; y += 1) {
      left.push(y * width + k);
      right.push(y * width + (width - 1 - k));
    }
  }
  const shares = [side(top), side(bottom), side(left), side(right)];
  const overall = shares.reduce((a, b) => a + b, 0) / 4;
  // Most of the border must be background for the picture to count as plain.
  if (1 - overall < PLAIN_BORDER_SHARE) return 'busy';
  return shares.some((share) => share > EDGE_CONTACT_SHARE) ? 'touching' : 'clear';
}
