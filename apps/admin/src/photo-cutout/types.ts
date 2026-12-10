// The Market's photo cutout switch (photo studio phase 2c; apps/api catalog): the mode, the daily
// cap, the cutouts of the last 24 hours and whether the studio itself is on. The panel shows what
// the API answers; it decides nothing.

export const PHOTO_CUTOUT_PATH = 'catalog/admin/photo-studio/cutout';
/** Protected: switching on or changing the cap asks for a fresh two-step code. */
export const PHOTO_CUTOUT_PERMISSION = 'catalog.photo-cutout.manage';
/** Holders of this see the page read-only. */
export const PHOTO_CUTOUT_VIEW_PERMISSION = 'catalog.product.view';
export const PHOTO_STUDIO_HREF = '/settings/photo-studio';
/** How often the banner reads the switch while the tab is visible. */
export const CUTOUT_BANNER_POLL_MS = 60_000;
export const CUTOUT_DAILY_CAP_MIN = 1;
export const CUTOUT_DAILY_CAP_MAX = 5000;

export type CutoutMode = 'off' | 'local-cpu';

export interface PhotoCutout {
  readonly mode: CutoutMode;
  readonly dailyCap: number;
  readonly version: number;
  readonly studioOn: boolean;
  readonly runsLast24h: number;
  /** ISO instant of the last change, null while the defaults are in force. */
  readonly changedAt: string | null;
}

/** The answer of the GET or PUT route, or null when it is not one. */
export function photoCutoutOf(body: unknown): PhotoCutout | null {
  if (typeof body !== 'object' || body === null) return null;
  const { mode, dailyCap, version, studioOn, runsLast24h, changedAt } = body as Record<
    string,
    unknown
  >;
  if (mode !== 'off' && mode !== 'local-cpu') return null;
  if (
    typeof dailyCap !== 'number' ||
    typeof version !== 'number' ||
    typeof studioOn !== 'boolean' ||
    typeof runsLast24h !== 'number'
  ) {
    return null;
  }
  return {
    mode,
    dailyCap,
    version,
    studioOn,
    runsLast24h,
    changedAt: typeof changedAt === 'string' ? changedAt : null,
  };
}

/** The cap as typed, or null when it is not a whole number in range. */
export function capOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= CUTOUT_DAILY_CAP_MIN && value <= CUTOUT_DAILY_CAP_MAX ? value : null;
}
