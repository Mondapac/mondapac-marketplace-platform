// The picture an admin set on a category (panel-site links PR 5). The API answers its own path
// (`imageUrl` of the category tree and of a category showcase tile); the browser loads it from the
// media origin (STOREFRONT_IMAGE_ORIGIN), as brand logos and product photos do. Only the exact
// shape of that path is taken, so an answer can never name where the browser loads from.

export type CategoryPictureSize = 'thumb' | 'medium' | 'large';

const CATEGORY_PICTURE_PATH =
  /^(\/catalog\/category-images\/[A-Z]{2}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(?:thumb|medium|large)$/u;

/** True for the path of a category picture on the API. */
export const isCategoryPicturePath = (value: unknown): value is string =>
  typeof value === 'string' && CATEGORY_PICTURE_PATH.test(value);

/**
 * The browser's URL of a category picture in the size a place draws: `thumb` (240 px) for circles
 * and small tiles. Undefined without a picture, for any other value and without a media origin:
 * the place then keeps its illustration.
 */
export function categoryPictureUrl(
  value: unknown,
  mediaOrigin: string | null,
  size: CategoryPictureSize = 'thumb',
): string | undefined {
  if (mediaOrigin === null || typeof value !== 'string') return undefined;
  const base = CATEGORY_PICTURE_PATH.exec(value)?.[1];
  return base === undefined ? undefined : `${mediaOrigin}${base}/${size}`;
}
