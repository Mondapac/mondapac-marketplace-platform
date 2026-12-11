// The Market's photo studio settings (photo studio phase 3a; apps/api catalog): the studio on or
// off, the background, how much of the square the product fills, the shadow and retouch
// strength, and the invisible mark (3g). The panel shows what the API answers and checks the typed values only to say what is
// wrong; the API decides.

export const PHOTO_STUDIO_SETTINGS_PATH = 'catalog/admin/photo-studio/settings';
export const STUDIO_FILL_MIN = 50;
export const STUDIO_FILL_MAX = 100;
export const STUDIO_STRENGTH_MIN = 0;
export const STUDIO_STRENGTH_MAX = 100;

export interface StudioSettings {
  readonly enabled: boolean;
  /** `#RRGGBB`, upper case. */
  readonly backgroundHex: string;
  readonly fillPercent: number;
  readonly shadowStrength: number;
  readonly retouchStrength: number;
  /** The invisible mark in every studio size (photo studio 3g). */
  readonly invisibleMark: boolean;
  readonly cutoutMode: 'off' | 'local-cpu';
  readonly version: number;
  /** ISO instant of the last change, null while the defaults are in force. */
  readonly changedAt: string | null;
}

/** The answer of the GET or PUT route, or null when it is not one. */
export function studioSettingsOf(body: unknown): StudioSettings | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (
    typeof b.enabled !== 'boolean' ||
    typeof b.backgroundHex !== 'string' ||
    !/^#[0-9A-Fa-f]{6}$/.test(b.backgroundHex) ||
    typeof b.fillPercent !== 'number' ||
    typeof b.shadowStrength !== 'number' ||
    typeof b.retouchStrength !== 'number' ||
    typeof b.invisibleMark !== 'boolean' ||
    (b.cutoutMode !== 'off' && b.cutoutMode !== 'local-cpu') ||
    typeof b.version !== 'number'
  ) {
    return null;
  }
  return {
    enabled: b.enabled,
    backgroundHex: b.backgroundHex.toUpperCase(),
    fillPercent: b.fillPercent,
    shadowStrength: b.shadowStrength,
    retouchStrength: b.retouchStrength,
    invisibleMark: b.invisibleMark,
    cutoutMode: b.cutoutMode,
    version: b.version,
    changedAt: typeof b.changedAt === 'string' ? b.changedAt : null,
  };
}

/** The colour as typed (`#` optional, any case), as `#RRGGBB`, or null when it is not one. */
export function hexOf(text: string): string | null {
  const trimmed = text.trim().replace(/^#/, '');
  return /^[0-9A-Fa-f]{6}$/.test(trimmed) ? `#${trimmed.toUpperCase()}` : null;
}

/** A whole number typed in `[min, max]`, or null. */
export function wholeOf(text: string, min: number, max: number): number | null {
  const trimmed = text.trim().replace(/%$/, '').trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= min && value <= max ? value : null;
}

/**
 * The background presets the page offers (a light neutral keeps the shop calm). Setting values,
 * not panel styling: the six hex digits without `#` (`hexOf` adds it).
 */
export const BACKGROUND_PRESETS = [
  { rgb: 'FFFFFF', key: 'white' },
  { rgb: 'F7F7F7', key: 'light-grey' },
  { rgb: 'FAF7F2', key: 'warm-white' },
] as const;
