// The seller's edits to one photo before it is sent (photo studio 4a): turn it in quarter turns and
// trim its edges. Pure arithmetic, shared by the preview and by the upload so both show the same
// picture. The browser does the work, so nothing but the edited photo ever leaves the device.

/** Quarter turns clockwise. */
export type Turns = 0 | 1 | 2 | 3;

/** How much of each edge is cut off, as a share (0 to 0.9) of the turned photo's width or height. */
export interface Trim {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface PhotoEdit {
  readonly turns: Turns;
  readonly trim: Trim;
}

/** The most that can be trimmed from one side, and the least that must stay in each direction. */
export const MAX_TRIM = 0.9;
export const MIN_KEPT = 0.1;

export const NO_TRIM: Trim = { left: 0, top: 0, right: 0, bottom: 0 };
export const NO_EDIT: PhotoEdit = { turns: 0, trim: NO_TRIM };

export const isUnedited = (edit: PhotoEdit): boolean =>
  edit.turns === 0 &&
  edit.trim.left === 0 &&
  edit.trim.top === 0 &&
  edit.trim.right === 0 &&
  edit.trim.bottom === 0;

/** Turns the photo a quarter turn to the right (`1`) or the left (`-1`). */
export function turned(edit: PhotoEdit, direction: 1 | -1): PhotoEdit {
  // The trim belongs to the picture as it was shown, so a turn starts the trim again.
  return { turns: ((edit.turns + direction + 4) % 4) as Turns, trim: NO_TRIM };
}

/** One side's trim, kept between 0 and what leaves at least MIN_KEPT of the opposite axis. */
export function withTrim(edit: PhotoEdit, side: keyof Trim, value: number): PhotoEdit {
  const opposite: Record<keyof Trim, keyof Trim> = {
    left: 'right',
    right: 'left',
    top: 'bottom',
    bottom: 'top',
  };
  const room = 1 - MIN_KEPT - edit.trim[opposite[side]];
  const next = Math.min(Math.max(0, Number.isFinite(value) ? value : 0), MAX_TRIM, room);
  return { ...edit, trim: { ...edit.trim, [side]: next } };
}

/** The photo's size once turned (a quarter turn swaps width and height). */
export const turnedSize = (
  width: number,
  height: number,
  turns: Turns,
): { readonly width: number; readonly height: number } =>
  turns % 2 === 1 ? { width: height, height: width } : { width, height };

/** The part kept, in pixels of the turned photo. */
export function keptRect(
  width: number,
  height: number,
  edit: PhotoEdit,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const turnedBox = turnedSize(width, height, edit.turns);
  const x = Math.round(edit.trim.left * turnedBox.width);
  const y = Math.round(edit.trim.top * turnedBox.height);
  return {
    x,
    y,
    width: Math.max(1, Math.round((1 - edit.trim.left - edit.trim.right) * turnedBox.width)),
    height: Math.max(1, Math.round((1 - edit.trim.top - edit.trim.bottom) * turnedBox.height)),
  };
}

/** The trim that keeps the largest centred square of a photo of this (turned) size. */
export function squareTrim(width: number, height: number): Trim {
  if (width === height) return NO_TRIM;
  if (width > height) {
    const side = (1 - height / width) / 2;
    return { left: side, right: side, top: 0, bottom: 0 };
  }
  const side = (1 - width / height) / 2;
  return { left: 0, right: 0, top: side, bottom: side };
}
