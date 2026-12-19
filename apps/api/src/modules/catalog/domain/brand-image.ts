// The brand's own pictures (brands v2 phase 2; design admin/brands v2 section 4). Two slots: the
// `logo`, fitted in a square box and kept transparent, and the wide `header` of the brand page,
// cropped to 4 to 1. A picture is shared by every Market, like its brand. Code only: no text of a
// picture is stored or audited.

export const BRAND_IMAGE_SLOTS = ['logo', 'header'] as const;
export type BrandImageSlot = (typeof BRAND_IMAGE_SLOTS)[number];

export function isBrandImageSlot(value: unknown): value is BrandImageSlot {
  return typeof value === 'string' && (BRAND_IMAGE_SLOTS as readonly string[]).includes(value);
}

/** The stored sizes: two square boxes for a logo, two widths of a 4 to 1 header. */
export const BRAND_IMAGE_SIZES = ['l128', 'l256', 'h800', 'h1600'] as const;
export type BrandImageSize = (typeof BRAND_IMAGE_SIZES)[number];

export function isBrandImageSize(value: string): value is BrandImageSize {
  return (BRAND_IMAGE_SIZES as readonly string[]).includes(value);
}

/** The sizes of a slot, largest first. */
export const BRAND_SLOT_SIZES: Readonly<Record<BrandImageSlot, readonly BrandImageSize[]>> = {
  logo: ['l256', 'l128'],
  header: ['h1600', 'h800'],
};

/** The formats written: a logo is transparent (PNG, never JPEG); a header is a photo (JPEG). */
export const BRAND_IMAGE_FORMATS = ['png', 'jpeg', 'webp', 'avif'] as const;
export type BrandImageFormat = (typeof BRAND_IMAGE_FORMATS)[number];

export const BRAND_SLOT_FORMATS: Readonly<Record<BrandImageSlot, readonly BrandImageFormat[]>> = {
  logo: ['png', 'webp', 'avif'],
  header: ['jpeg', 'webp', 'avif'],
};

/** The format a route without an ending serves: the slot's fallback. */
export const BRAND_SLOT_FALLBACK: Readonly<Record<BrandImageSlot, BrandImageFormat>> = {
  logo: 'png',
  header: 'jpeg',
};

export const BRAND_IMAGE_CONTENT_TYPE = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
} as const satisfies Record<BrandImageFormat, string>;

/** The slot a size belongs to. */
export function slotOfSize(size: BrandImageSize): BrandImageSlot {
  return size.startsWith('l') ? 'logo' : 'header';
}

/** The largest accepted upload in bytes, per slot. */
export const MAX_BRAND_IMAGE_UPLOAD_BYTES: Readonly<Record<BrandImageSlot, number>> = {
  logo: 2 * 1024 * 1024,
  header: 4 * 1024 * 1024,
};
/** A logo must be at least this wide and tall. */
export const MIN_BRAND_LOGO_SIDE = 64;
/** A header must be at least this wide and tall (half of the 1600 x 400 the page shows). */
export const MIN_BRAND_HEADER = { width: 800, height: 200 } as const;

/**
 * The object key of one rendition: built by code from the id and closed values, never from a
 * request (a CHECK of `brand_image_renditions` says the same).
 */
export function brandImageObjectKey(
  imageId: string,
  size: BrandImageSize,
  format: BrandImageFormat,
): string {
  return `brand-images/${imageId}/${size}-${format}`;
}

/** The URL ending of a format: none for the slot's fallback, `.webp` or `.avif` otherwise. */
function extensionOf(slot: BrandImageSlot, format: BrandImageFormat): string {
  return format === BRAND_SLOT_FALLBACK[slot] ? '' : `.${format}`;
}

/**
 * The public path of a rendition, built by code. The Market is in the path because an `<img>`
 * request cannot send `x-market-id`; the picture itself is the same in every Market. A new upload
 * has a new id, so the path is also its version.
 */
export function brandImagePath(
  marketId: string,
  imageId: string,
  size: BrandImageSize,
  format: BrandImageFormat,
): string {
  return `/catalog/brand-images/${marketId}/${imageId}/${size}${extensionOf(slotOfSize(size), format)}`;
}

/** The paths of one picture: per size, one path per format of its slot. */
export interface BrandPictureView {
  readonly imageId: string;
  /** The size of the largest rendition. */
  readonly width: number;
  readonly height: number;
  readonly sizes: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export function brandPictureOf(
  marketId: string,
  slot: BrandImageSlot,
  image: { readonly id: string; readonly width: number; readonly height: number },
): BrandPictureView {
  return {
    imageId: image.id,
    width: image.width,
    height: image.height,
    sizes: Object.fromEntries(
      BRAND_SLOT_SIZES[slot].map((size) => [
        size,
        Object.fromEntries(
          BRAND_SLOT_FORMATS[slot].map((format) => [
            format,
            brandImagePath(marketId, image.id, size, format),
          ]),
        ),
      ]),
    ),
  };
}
