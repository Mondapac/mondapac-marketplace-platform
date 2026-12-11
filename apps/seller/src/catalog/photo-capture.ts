// Judging the live camera picture while the seller frames a photo (photo studio 4c): too little
// light, and a shaking hand. Pure arithmetic on small grey copies, so it is tested without a camera.

/** Mean brightness (0 to 255) under which the picture is too dim (the server calls a photo dark under 55). */
export const LOW_LIGHT_BELOW = 60;
/** Mean difference of grey values between two frames above which the camera is moving too much. */
export const SHAKE_ABOVE = 12;
/** The side of the grey copy the live checks use. */
export const SAMPLE_SIDE = 48;

export type CaptureHint = 'low-light' | 'shaky';

export const meanOf = (grey: Uint8Array): number => {
  if (grey.length === 0) return 0;
  let total = 0;
  for (const value of grey) total += value;
  return total / grey.length;
};

/** The mean absolute difference of two grey copies of the same size (0 when they cannot be compared). */
export function motionBetween(previous: Uint8Array, current: Uint8Array): number {
  if (previous.length === 0 || previous.length !== current.length) return 0;
  let total = 0;
  for (let i = 0; i < current.length; i += 1) total += Math.abs(current[i]! - previous[i]!);
  return total / current.length;
}

/**
 * The hints for the newest frames (oldest first). Shaking needs two of the last three comparisons
 * to be over the limit, so one bump does not flash a warning.
 */
export function captureHintsOf(frames: readonly Uint8Array[]): CaptureHint[] {
  const hints: CaptureHint[] = [];
  const latest = frames.at(-1);
  if (latest === undefined) return hints;
  if (meanOf(latest) < LOW_LIGHT_BELOW) hints.push('low-light');
  const recent = frames.slice(-4);
  let over = 0;
  for (let i = 1; i < recent.length; i += 1) {
    if (motionBetween(recent[i - 1]!, recent[i]!) > SHAKE_ABOVE) over += 1;
  }
  if (over >= 2) hints.push('shaky');
  return hints;
}
