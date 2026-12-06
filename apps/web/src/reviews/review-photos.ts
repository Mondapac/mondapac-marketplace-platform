// Where the browser loads a review photo from (reviews v2 phase 6). The API sends a photo's id and
// size only, never a URL: the page builds the URL here from the photo origin and the Market of the
// host (public photos), or the site's own relay (the buyer's own photos, with the session). Only a
// UUID ever reaches a path.

export type ReviewPhotoSize = 'thumb' | 'large';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const MARKET_ID = /^[A-Z]{2}$/u;

/** The photo origin and Market the server gave the page; null: photos are not shown. */
export interface PhotoBase {
  readonly origin: string;
  readonly marketId: string;
}

/** Builds the URL of one photo; undefined for an id that is not a UUID. */
export type ReviewPhotoUrl = (photoId: string, size: ReviewPhotoSize) => string | undefined;

/** A published review's photo, from the API's public route on the photo origin. */
export function publicReviewPhotoUrl(base: PhotoBase | null): ReviewPhotoUrl | null {
  if (base === null || !MARKET_ID.test(base.marketId)) return null;
  return (photoId, size) =>
    UUID.test(photoId)
      ? `${base.origin}/reviews/public-photos/${base.marketId}/${photoId.toLowerCase()}/${size}`
      : undefined;
}

/** The buyer's own photo, in any status of the review, through the site's session relay. */
export const ownReviewPhotoUrl: ReviewPhotoUrl = (photoId, size) =>
  UUID.test(photoId) ? `/api/reviews/me/photos/${photoId.toLowerCase()}/${size}` : undefined;
