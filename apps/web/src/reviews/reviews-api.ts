import { call, isRecord, type ApiResult } from '../account/customer-api.ts';
import {
  myReviewsOf,
  ownReviewOf,
  reviewsPageOf,
  toReviewOf,
  type MyReviews,
  type OwnReview,
  type QuickTag,
  type ReviewsPage,
  type ToReview,
} from './reviews-model.ts';

// The buyer's review calls, made from the browser through the same-origin relay (live mode). The
// text of a review goes only in a request body; nothing here logs it.

/** What the buyer's form sends for a review. */
export interface ReviewInput {
  readonly rating: number;
  readonly title: string;
  readonly body: string;
  readonly anonymous: boolean;
  /**
   * The quick tags the buyer tapped (reviews v2 phase 3); left out when the form offered none, so
   * an edit never clears tags the Market has switched off for now.
   */
  readonly tags?: readonly QuickTag[];
}

/** An empty field is left out of a new review and cleared on an edit. */
const trimmed = (value: string): string => value.trim();

/** `GET reviews/me/to-review`: what is delivered, inside the window and not yet reviewed. */
export function readToReview(): Promise<ApiResult<ToReview>> {
  return call('GET', 'reviews/me/to-review', undefined, (json) => toReviewOf(json) ?? undefined);
}

/** `GET reviews/me`: the buyer's own reviews and seller ratings. */
export function readMyReviews(): Promise<ApiResult<MyReviews>> {
  return call('GET', 'reviews/me', undefined, (json) => myReviewsOf(json) ?? undefined);
}

export interface SubmittedReview {
  /** `purchase-recorded`: the product was reviewed before; only the "bought from" moved. */
  readonly outcome: 'created' | 'resubmitted' | 'purchase-recorded';
  readonly review: OwnReview;
}

/** `POST reviews/products`. */
export function submitReview(
  productId: string,
  input: ReviewInput,
): Promise<ApiResult<SubmittedReview>> {
  const title = trimmed(input.title);
  const body = trimmed(input.body);
  return call(
    'POST',
    'reviews/products',
    {
      productId,
      rating: input.rating,
      ...(title === '' ? {} : { title }),
      ...(body === '' ? {} : { body }),
      anonymous: input.anonymous,
      ...(input.tags === undefined || input.tags.length === 0 ? {} : { tags: [...input.tags] }),
    },
    (json) => {
      const review = ownReviewOf(json.review);
      const outcome = json.outcome;
      if (review === null) return undefined;
      if (outcome !== 'created' && outcome !== 'resubmitted' && outcome !== 'purchase-recorded') {
        return undefined;
      }
      return { outcome, review };
    },
  );
}

/** `PATCH reviews/products/:id`: the author edits their review. */
export function editReview(id: string, input: ReviewInput): Promise<ApiResult<OwnReview>> {
  const title = trimmed(input.title);
  const body = trimmed(input.body);
  return call(
    'PATCH',
    `reviews/products/${encodeURIComponent(id)}`,
    {
      rating: input.rating,
      title: title === '' ? null : title,
      body: body === '' ? null : body,
      anonymous: input.anonymous,
      ...(input.tags === undefined ? {} : { tags: [...input.tags] }),
    },
    (json) => ownReviewOf(json) ?? undefined,
  );
}

/**
 * `POST reviews/products/:id/photos`: one photo onto the buyer's own review (reviews v2 phase 6),
 * as standard base64 of the JPEG the browser made. The answer is the review, now held for a
 * moderator.
 */
export function addReviewPhoto(reviewId: string, data: string): Promise<ApiResult<OwnReview>> {
  return call(
    'POST',
    `reviews/products/${encodeURIComponent(reviewId)}/photos`,
    { data },
    (json) => ownReviewOf(json) ?? undefined,
  );
}

/** `DELETE reviews/products/:id/photos/:photoId`: the author takes one photo off. */
export function removeReviewPhoto(
  reviewId: string,
  photoId: string,
): Promise<ApiResult<OwnReview>> {
  return call(
    'DELETE',
    `reviews/products/${encodeURIComponent(reviewId)}/photos/${encodeURIComponent(photoId)}`,
    undefined,
    (json) => ownReviewOf(json) ?? undefined,
  );
}

/** `DELETE reviews/products/:id`: the author deletes their review. */
export function deleteReview(id: string): Promise<ApiResult<true>> {
  return call('DELETE', `reviews/products/${encodeURIComponent(id)}`, undefined, (json) =>
    isRecord(json) && json.status === 'deleted-by-author' ? true : undefined,
  );
}

export const REASONS = ['damaged', 'missing-items', 'temperature', 'other'] as const;
export type ArrivalReason = (typeof REASONS)[number];

export interface SellerRatingInput {
  readonly satisfaction: number;
  readonly asDescribed: boolean;
  readonly arrivedOk: boolean;
  readonly reasonCode: ArrivalReason | null;
}

/** `POST reviews/seller-orders/:id/rating`. */
export function rateSellerOrder(
  sellerOrderId: string,
  input: SellerRatingInput,
): Promise<ApiResult<true>> {
  return call(
    'POST',
    `reviews/seller-orders/${encodeURIComponent(sellerOrderId)}/rating`,
    {
      satisfaction: input.satisfaction,
      asDescribed: input.asDescribed,
      arrivedOk: input.arrivedOk,
      // The reason is asked only when the order did not arrive well.
      ...(input.arrivedOk || input.reasonCode === null ? {} : { reasonCode: input.reasonCode }),
    },
    (json) => (isRecord(json) ? true : undefined),
  );
}

export type ReviewSort = 'recent' | 'helpful';

export interface HelpfulAnswer {
  readonly helpfulCount: number;
  readonly voted: boolean;
}

const helpfulOf = (json: Record<string, unknown>): HelpfulAnswer | undefined =>
  typeof json.helpfulCount === 'number' &&
  Number.isSafeInteger(json.helpfulCount) &&
  typeof json.voted === 'boolean'
    ? { helpfulCount: json.helpfulCount, voted: json.voted }
    : undefined;

/** `PUT reviews/products/:id/helpful`: the signed-in buyer marks a published review helpful. */
export function markHelpful(publicId: string): Promise<ApiResult<HelpfulAnswer>> {
  return call(
    'PUT',
    `reviews/products/${encodeURIComponent(publicId)}/helpful`,
    undefined,
    helpfulOf,
  );
}

/** `DELETE reviews/products/:id/helpful`: takes the vote back. */
export function unmarkHelpful(publicId: string): Promise<ApiResult<HelpfulAnswer>> {
  return call(
    'DELETE',
    `reviews/products/${encodeURIComponent(publicId)}/helpful`,
    undefined,
    helpfulOf,
  );
}

/**
 * `POST reviews/products/:id/report`: the signed-in buyer reports a published review with a reason.
 * A repeat is the same answer; the answer never says whether the review reached the moderators.
 */
export function reportReview(publicId: string, reasonCode: string): Promise<ApiResult<true>> {
  return call(
    'POST',
    `reviews/products/${encodeURIComponent(publicId)}/report`,
    { reasonCode },
    (json) => (isRecord(json) && json.reported === true ? true : undefined),
  );
}

/** One page of a product's published reviews through the site's own route (anonymous). */
export async function readReviewsPage(
  productId: string,
  options: {
    readonly stars?: number;
    readonly cursor?: string;
    readonly sort?: ReviewSort;
    readonly tag?: QuickTag;
    /** Only reviews with a photo (reviews v2 phase 6). */
    readonly withPhotos?: boolean;
  },
): Promise<ReviewsPage | null> {
  const query = new URLSearchParams();
  if (options.stars !== undefined) query.set('stars', String(options.stars));
  if (options.cursor !== undefined) query.set('cursor', options.cursor);
  if (options.sort === 'helpful') query.set('sort', 'helpful');
  if (options.tag !== undefined) query.set('tag', options.tag);
  if (options.withPhotos === true) query.set('photos', 'with');
  const suffix = query.size === 0 ? '' : `?${query.toString()}`;
  try {
    const response = await fetch(`/api/product-reviews/${encodeURIComponent(productId)}${suffix}`, {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return reviewsPageOf(await response.json());
  } catch {
    return null;
  }
}
