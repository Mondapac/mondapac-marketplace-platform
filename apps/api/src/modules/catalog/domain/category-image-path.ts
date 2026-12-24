/** The stored sizes of a category picture (JPEG): 240, 800 and 1600 pixels on the long side. */
export const CATEGORY_PICTURE_SIZES = ['thumb', 'medium', 'large'] as const;
export type CategoryPictureSize = (typeof CATEGORY_PICTURE_SIZES)[number];

/**
 * The public path of a category picture, built by code. The Market is in the path because an
 * `<img>` request cannot send `x-market-id`. A new picture has a new id, so the path is also its
 * version.
 */
export function categoryImagePath(
  marketId: string,
  imageId: string,
  size: CategoryPictureSize,
): string {
  return `/catalog/category-images/${marketId}/${imageId}/${size}`;
}
