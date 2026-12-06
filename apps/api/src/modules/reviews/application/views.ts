import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { AuthorLabel } from '../domain/author';
import type { ReviewStatus, SellerRatingReason, SellerRatingStatus } from '../domain/rules';
import { windowEndsAt } from '../domain/rules';
import type { ProductReviewRecord, SellerRatingRecord } from './ports/review.repository';
import type { ReviewPhotoRecord } from './ports/review-photo.repository';

// What the use cases answer. Ids, codes and the author's own text only; the product name, the
// store name and the author's name are read by the web through catalog, sellers and the label
// below. A review's text is returned to its author and, once published, to the public: never to
// a log, an event or an audit row.

/** A review as its author sees it (any status, with the edit deadline). */
export interface OwnReviewView {
  readonly id: Id<'ProductReview'>;
  readonly productId: Id<'Product'>;
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly locale: string;
  readonly anonymous: boolean;
  /** `held` means it waits for a human; the author is not told why. */
  readonly status: ReviewStatus;
  readonly createdAt: Temporal.Instant;
  readonly editedAt: Temporal.Instant | null;
  readonly publishedAt: Temporal.Instant | null;
  readonly lastPurchaseAt: Temporal.Instant;
  /** After this instant the author can no longer edit (delete stays possible). */
  readonly editableUntil: Temporal.Instant;
  /**
   * Why a moderator hid or removed the review: one code of the closed hide or remove list, or
   * null (not hidden, hidden by the system, or a code the buyer is not shown). Never text.
   */
  readonly hiddenReason: string | null;
  /** The quick tags the author tapped (reviews v2 phase 3), as stored. */
  readonly tags: readonly string[];
  /** The author's photos (reviews v2 phase 6), oldest first; the author sees them in any status. */
  readonly photos: readonly ReviewPhotoView[];
}

/**
 * A photo of a review as a reader gets it: the random public id (the routes build its address)
 * and the size of the large rendition. Never an object key.
 */
export interface ReviewPhotoView {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export const reviewPhotoView = (photo: ReviewPhotoRecord): ReviewPhotoView => ({
  id: photo.publicId,
  width: photo.width,
  height: photo.height,
});

export function ownReviewView(
  record: ProductReviewRecord,
  editWindowDays: number,
  hiddenReason: string | null = null,
  photos: readonly ReviewPhotoRecord[] = [],
): OwnReviewView {
  return {
    id: record.id,
    productId: record.productId,
    offerId: record.offerId,
    sellerId: record.sellerId,
    rating: record.rating,
    title: record.title,
    body: record.body,
    locale: record.locale,
    anonymous: record.anonymous,
    status: record.status,
    createdAt: record.createdAt,
    editedAt: record.editedAt,
    publishedAt: record.publishedAt,
    lastPurchaseAt: record.lastPurchaseAt,
    editableUntil: windowEndsAt(record.createdAt, editWindowDays),
    hiddenReason,
    tags: record.tags,
    photos: photos.map(reviewPhotoView),
  };
}

export interface OwnSellerRatingView {
  readonly id: Id<'SellerRating'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly satisfaction: number;
  /** Null when the Market did not ask the question. */
  readonly asDescribed: boolean | null;
  readonly arrivedOk: boolean | null;
  readonly reasonCode: SellerRatingReason | null;
  readonly status: SellerRatingStatus;
  readonly createdAt: Temporal.Instant;
}

export const ownSellerRatingView = (record: SellerRatingRecord): OwnSellerRatingView => ({
  id: record.id,
  // The author's own rating always has its order: it is dropped only with the account (N11).
  sellerOrderId: record.sellerOrderId as Id<'SellerOrder'>,
  sellerId: record.sellerId,
  satisfaction: record.satisfaction,
  asDescribed: record.asDescribed,
  arrivedOk: record.arrivedOk,
  reasonCode: record.reasonCode,
  status: record.status,
  createdAt: record.createdAt,
});

/** A published review as the public sees it. */
export interface PublicReviewView {
  /** The random public id (not the internal, time-ordered one). */
  readonly id: string;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly locale: string;
  readonly author: AuthorLabel;
  /** The offer and seller of the latest purchase: the "Bought from" label. */
  readonly boughtFrom: { readonly offerId: Id<'Offer'>; readonly sellerId: Id<'Seller'> };
  /** The day only (`YYYY-MM-DD`, UTC): an exact time could link an anonymous review to an order. */
  readonly publishedOn: string;
  readonly editedOn: string | null;
  /** How many accounts found the review helpful (a number only: never who). */
  readonly helpfulCount: number;
  /** The shop's one public reply, if it wrote one. */
  readonly reply: PublicReplyView | null;
  /** Quick tags the buyer tapped that the Market still offers (reviews v2 phase 3). */
  readonly tags: readonly string[];
  /** The review's photos (reviews v2 phase 6), oldest first; none while photos are off. */
  readonly photos: readonly ReviewPhotoView[];
}

/** The shop's reply as the public sees it: the day only, like the review. */
export interface PublicReplyView {
  readonly sellerId: Id<'Seller'>;
  readonly body: string;
  readonly repliedOn: string;
  readonly editedOn: string | null;
}

export interface CardRating {
  readonly productId: Id<'Product'>;
  readonly count: number;
  /** Hundredths of a star (433 is 4.33). */
  readonly averageTimes100: number;
}
