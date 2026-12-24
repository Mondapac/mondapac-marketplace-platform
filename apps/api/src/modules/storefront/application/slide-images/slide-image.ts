import type { Id } from '@mondapac/shared-kernel';
import type { ImageFormat } from '../../../../platform/images/image-pipeline';
import { formatKeySuffix } from '../../../../platform/images/image-variant';

/**
 * The stored sizes of a slide image: wide pictures for desktop, tall ones for mobile, and the whole
 * picture of a picture-only popup.
 */
export const SLIDE_IMAGE_SIZES = [
  'desktop',
  'desktop-small',
  'mobile',
  'mobile-small',
  'popup',
  'popup-small',
] as const;
export type SlideImageSize = (typeof SLIDE_IMAGE_SIZES)[number];

export function isSlideImageSize(value: string): value is SlideImageSize {
  return (SLIDE_IMAGE_SIZES as readonly string[]).includes(value);
}

/** The shapes a popup picture may have, width by height: from a square to 4:3. */
const POPUP_SHAPE = { least: 1, most: 4 / 3 } as const;
/** A crop is in whole pixels, so its shape may miss the limit by a hair. */
const SHAPE_TOLERANCE = 0.01;

export function isPopupShape(width: number, height: number): boolean {
  const ratio = width / height;
  return (
    ratio >= POPUP_SHAPE.least - SHAPE_TOLERANCE && ratio <= POPUP_SHAPE.most + SHAPE_TOLERANCE
  );
}

/** The largest accepted upload in bytes (one picture). */
export const MAX_SLIDE_UPLOAD_BYTES = 4 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The library image a slide's `image.ref` names, or null when the ref is a ready-made image key of
 * the buyer app (those are never UUIDs).
 */
export function libraryImageOf(ref: string): Id<'SlideImage'> | null {
  return UUID.test(ref) ? (ref as Id<'SlideImage'>) : null;
}

/**
 * The object key of one rendition: built by code from the id and a closed size, never from a
 * request (a CHECK of `slide_image_renditions` says the same).
 */
export function slideImageObjectKey(
  imageId: Id<'SlideImage'>,
  size: SlideImageSize,
  format: ImageFormat = 'jpeg',
): string {
  return `slide-images/${imageId}/${size}${formatKeySuffix(format)}`;
}

/**
 * The public path of a rendition, built by code. The Market is in the path because an `<img>`
 * request cannot send `x-market-id`.
 */
export function slideImagePath(marketId: string, imageId: string, size: SlideImageSize): string {
  return `/storefront/slide-images/${marketId}/${imageId}/${size}`;
}

/** Deletes objects one by one; a failure leaves an unreachable object, never an error to the caller. */
export async function removeObjects(
  store: { delete(key: string): Promise<void> },
  keys: readonly string[],
): Promise<void> {
  await Promise.all(keys.map((key) => store.delete(key).catch(() => undefined)));
}
