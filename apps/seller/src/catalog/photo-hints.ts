// The quality hints the seller sees before a photo is sent (photo studio 4b). The same thresholds
// as the server's quality control (apps/api/src/platform/images/quality-checks.ts), judged on the
// picture as turned and trimmed, so the seller can fix a photo before it is uploaded. Hints are
// advice: only the server decides (it refuses a photo under 500 px when the studio is on).

/** The longest side under which the server refuses a photo while the studio is on (Q4). */
export const REFUSE_BELOW_PX = 500;
/** The longest side under which the server warns "small" (Q4). */
export const WARN_BELOW_PX = 1000;
/** Laplacian variance of the 512 px grey copy under which a photo reads as blurred. */
export const BLUR_BELOW = 20;
const DARK_MEAN_BELOW = 55;
const BRIGHT_MEAN_ABOVE = 235;

/** What is measured on the picture that would be sent. */
export interface HintMetrics {
  /** The longest side of the picture that would be sent, in pixels (before the 2048 px limit). */
  readonly longestSide: number;
  readonly laplacianVariance: number;
  readonly meanLuma: number;
  /** Shares (0 to 1) of grey values at 250 or more, under 180 and under 40. */
  readonly veryLight: number;
  readonly notLight: number;
  readonly veryDark: number;
}

export type Hint = 'too-small' | 'small' | 'blurry' | 'dark' | 'bright';

/** The hints for a measured picture, most serious first. */
export function hintsOf(metrics: HintMetrics): Hint[] {
  const hints: Hint[] = [];
  if (metrics.longestSide < REFUSE_BELOW_PX) hints.push('too-small');
  else if (metrics.longestSide < WARN_BELOW_PX) hints.push('small');
  if (metrics.laplacianVariance < BLUR_BELOW) hints.push('blurry');
  if (metrics.meanLuma < DARK_MEAN_BELOW || metrics.veryDark > 0.6) hints.push('dark');
  // A white background is normal: burnt out means light everywhere, with no darker product.
  if (metrics.meanLuma > BRIGHT_MEAN_ABOVE && metrics.veryLight > 0.7 && metrics.notLight < 0.03) {
    hints.push('bright');
  }
  return hints;
}

/** Measures grey values (one byte each) of a picture `width` pixels wide. */
export function measureGrey(
  grey: Uint8Array,
  width: number,
  height: number,
  longestSide: number,
): HintMetrics {
  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const laplacian =
        4 * grey[i]! - grey[i - 1]! - grey[i + 1]! - grey[i - width]! - grey[i + width]!;
      sum += laplacian;
      sumSquares += laplacian * laplacian;
      count += 1;
    }
  }
  const mean = count === 0 ? 0 : sum / count;
  // A picture too small to measure is not called blurred.
  const laplacianVariance =
    count === 0 ? Number.POSITIVE_INFINITY : sumSquares / count - mean * mean;
  let total = 0;
  let veryLight = 0;
  let notLight = 0;
  let veryDark = 0;
  for (const value of grey) {
    total += value;
    if (value >= 250) veryLight += 1;
    if (value < 180) notLight += 1;
    if (value < 40) veryDark += 1;
  }
  const pixels = Math.max(1, grey.length);
  return {
    longestSide,
    laplacianVariance,
    meanLuma: total / pixels,
    veryLight: veryLight / pixels,
    notLight: notLight / pixels,
    veryDark: veryDark / pixels,
  };
}
