// Photos on reviews (reviews v2 phase 6, design section 4.2; owner decision Q3 of 5 Dec 2026). A
// buyer may add up to the Market's number of photos (1 to 3) to their own review. Every photo is
// decoded and written again by the server (type by content, location and every other metadata
// block dropped, bounded size), scanned for malware when a scanner is configured (always in
// production), and a review that gains a photo is held for a human before anyone else sees it.
// A photo is shown only while its review is published. A photo that leaves (its author removes
// it, deletes the review or the account, or a moderator removes it or the whole review) is marked
// `deleting` at once, so no route serves it again, and the file sweep then deletes its files and
// its row.

/** The most photos a review can ever carry (the table CHECK); the Market's own number is lower. */
export const MAX_PHOTOS_PER_REVIEW = 3;

/** The stored sizes: `large` for the photo viewer, `thumb` (square) for the review and the strip. */
export const REVIEW_PHOTO_SIZES = ['large', 'thumb'] as const;
export type ReviewPhotoSize = (typeof REVIEW_PHOTO_SIZES)[number];

export const isReviewPhotoSize = (value: unknown): value is ReviewPhotoSize =>
  typeof value === 'string' && (REVIEW_PHOTO_SIZES as readonly string[]).includes(value);

/**
 * The largest accepted upload in bytes. The site shrinks a photo in the browser first, so a
 * normal upload is far smaller; this bounds what the server decodes.
 */
export const REVIEW_PHOTO_MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** The longest side of an upload must be at least this, in pixels (a real photo, not an icon). */
export const REVIEW_PHOTO_MIN_LONGEST_SIDE = 320;

/** The outputs, largest first: the viewer's photo fits in 1280 px; the thumb is a 320 px square. */
export const REVIEW_PHOTO_RENDITIONS = [
  { size: 'large', width: 1280, height: 1280, fit: 'inside' },
  { size: 'thumb', width: 320, height: 320, fit: 'cover' },
] as const satisfies readonly {
  readonly size: ReviewPhotoSize;
  readonly width: number;
  readonly height: number;
  readonly fit: 'inside' | 'cover';
}[];

/** `active`: shown with its review; `deleting`: never served again, the sweep removes it. */
export type ReviewPhotoStatus = 'active' | 'deleting';

/**
 * The object key of one rendition: built by code from the Market, the photo's id and a closed size,
 * never from a request (a CHECK of `reviews.review_photos` says the same). Distinct from every other
 * module's keys.
 */
export function reviewPhotoObjectKey(
  marketId: string,
  photoId: string,
  size: ReviewPhotoSize,
): string {
  return `review-photos/${marketId}/${photoId}/${size}`;
}

/** How many photos a review may still take: the Market's number less those it has. */
export const photosLeft = (max: number, current: number): number => Math.max(0, max - current);

/** The moderation log's reason codes for a photo the author added or removed. */
export const PHOTO_ADDED_REASON = 'photo-added';
export const PHOTO_REMOVED_REASON = 'photo-removed';

/** The signal a review with a photo carries, so the admin queue shows why it waits. */
export const PHOTO_SIGNAL = 'has-photo';

/** Why a moderator removed one photo (a closed list, like the hide and remove reasons). */
export const PHOTO_REMOVE_REASONS = [
  'personal-information',
  'offensive',
  'not-the-product',
  'low-quality',
  'other',
] as const;
export type PhotoRemoveReason = (typeof PHOTO_REMOVE_REASONS)[number];

export const isPhotoRemoveReason = (value: unknown): value is PhotoRemoveReason =>
  typeof value === 'string' && (PHOTO_REMOVE_REASONS as readonly string[]).includes(value);

/** How many photos the product page's strip shows at most. */
export const PHOTO_STRIP_LIMIT = 12;

/** Rows the file sweep handles in one run (it runs often, so a small batch keeps runs short). */
export const PHOTO_SWEEP_BATCH = 200;
