// One seller's photo studio numbers (GET catalog/admin/sellers/:sellerId/photo-studio; photo studio
// 3i). Plain module, no 'use client': the seller page (a server component) calls these.
export const SELLER_PHOTO_STUDIO_PERMISSION = 'catalog.product.view';
export const sellerPhotoStudioPath = (sellerId: string): string =>
  `catalog/admin/sellers/${sellerId}/photo-studio`;

/** What the studio did with the seller's clean photos; the five rows add up to `photos`. */
export interface SellerPhotoCounts {
  readonly photos: number;
  readonly original: number;
  /** Of `original`, the photos an admin forced. */
  readonly originalForced: number;
  readonly studio: number;
  readonly processing: number;
  readonly failed: number;
  readonly waiting: number;
}

export interface SellerPhotoStudio {
  /** The Market's studio switch (Settings › Photo studio). */
  readonly studioEnabled: boolean;
  /** Background removal can run in the Market now. */
  readonly cutoutAvailable: boolean;
  /** Photos counted for the seller's quota this Market month. */
  readonly used: number;
  /** `YYYY-MM-DD`, the day the count starts again. */
  readonly resetsOn: string;
  readonly photos: SellerPhotoCounts;
}

const COUNT_KEYS = [
  'photos',
  'original',
  'originalForced',
  'studio',
  'processing',
  'failed',
  'waiting',
] as const;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** The read checked; anything else is treated as unreadable (the card says so). */
export function sellerPhotoStudioOf(value: unknown): SellerPhotoStudio | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const p = v.photos;
  if (typeof p !== 'object' || p === null) return null;
  const counts = p as Record<string, unknown>;
  if (!COUNT_KEYS.every((key) => isCount(counts[key]))) return null;
  if (
    typeof v.studioEnabled !== 'boolean' ||
    typeof v.cutoutAvailable !== 'boolean' ||
    !isCount(v.used) ||
    typeof v.resetsOn !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v.resetsOn)
  ) {
    return null;
  }
  return {
    studioEnabled: v.studioEnabled,
    cutoutAvailable: v.cutoutAvailable,
    used: v.used,
    resetsOn: v.resetsOn,
    photos: {
      photos: counts.photos as number,
      original: counts.original as number,
      originalForced: counts.originalForced as number,
      studio: counts.studio as number,
      processing: counts.processing as number,
      failed: counts.failed as number,
      waiting: counts.waiting as number,
    },
  };
}
