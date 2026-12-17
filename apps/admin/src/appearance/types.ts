// Answers and keys of the storefront Appearance routes (apps/api storefront module; site logo,
// john 16 Dec 2026). The panel follows what the API answers; it checks a few things first only so
// that an obvious mistake never leaves the page. The API checks everything again.

export const APPEARANCE_VIEW_PERMISSION = 'storefront.appearance.view';
export const APPEARANCE_MANAGE_PERMISSION = 'storefront.appearance.manage';

export const LOGO_PATH = 'storefront/admin/appearance/logo';
export const LOGO_IMAGES_PATH = `${LOGO_PATH}/images`;

export type LogoSlot = 'main' | 'mark' | 'footer';
export const LOGO_SLOTS: readonly LogoSlot[] = ['main', 'mark', 'footer'];

/** What the file picker offers and what the API accepts. */
export const LOGO_ACCEPT = 'image/png,image/webp,image/jpeg';
export const LOGO_TYPES: readonly string[] = ['image/png', 'image/webp', 'image/jpeg'];
export const MAX_LOGO_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_ALT = 125;

/** One picture of a slot: its id and the pixel size of its larger rendition. */
export interface LogoPicture {
  readonly imageId: string;
  readonly width: number;
  readonly height: number;
}

export interface LogoAnswer {
  readonly version: number;
  readonly main: LogoPicture | null;
  readonly mark: LogoPicture | null;
  readonly footer: LogoPicture | null;
  readonly footerEnabled: boolean;
  readonly altText: string | null;
}

function pictureOf(value: unknown): LogoPicture | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const { imageId, width, height } = row;
  if (typeof imageId !== 'string' || typeof width !== 'number' || typeof height !== 'number') {
    return null;
  }
  return { imageId, width, height };
}

/** The settings as the API answers them, or null when the answer is not that shape. */
export function logoAnswerOf(body: unknown): LogoAnswer | null {
  if (typeof body !== 'object' || body === null) return null;
  const row = body as Record<string, unknown>;
  if (typeof row.version !== 'number' || typeof row.footerEnabled !== 'boolean') return null;
  if (row.altText !== null && typeof row.altText !== 'string') return null;
  return {
    version: row.version,
    main: pictureOf(row.main),
    mark: pictureOf(row.mark),
    footer: pictureOf(row.footer),
    footerEnabled: row.footerEnabled,
    altText: row.altText,
  };
}

/** The size a slot is shown at in the panel: wide logos at 80 px high, the mark at 64 px. */
export const previewSizeOf = (slot: LogoSlot): 'h80' | 'm64' => (slot === 'mark' ? 'm64' : 'h80');

/** The admin-only route that serves one saved or just uploaded picture, for the preview. */
export const previewUrl = (slot: LogoSlot, imageId: string): string =>
  `/api/${LOGO_IMAGES_PATH}/${imageId}/${previewSizeOf(slot)}`;
