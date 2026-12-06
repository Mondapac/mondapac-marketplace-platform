import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ReviewStatus } from '../../domain/rules';
import type { ReviewPhotoStatus } from '../../domain/review-photos';

export const REVIEW_PHOTO_REPOSITORY = Symbol('REVIEW_PHOTO_REPOSITORY');

/** One photo row (`reviews.review_photos`, reviews v2 phase 6). */
export interface ReviewPhotoRecord {
  readonly id: Id<'ReviewPhoto'>;
  /** The random id the public and the author see (made by the database). */
  readonly publicId: string;
  readonly reviewId: Id<'ProductReview'>;
  readonly status: ReviewPhotoStatus;
  /** Of the large rendition, in pixels. */
  readonly width: number;
  readonly height: number;
  readonly largeKey: string;
  readonly thumbKey: string;
  readonly largeBytes: number;
  readonly createdAt: Temporal.Instant;
}

/** A photo to insert; the database makes its public id. */
export type NewReviewPhoto = Omit<ReviewPhotoRecord, 'publicId' | 'status'>;

/** A photo found by its public id with what a route needs to decide who may see it. */
export interface ReviewPhotoLookup {
  readonly photo: ReviewPhotoRecord;
  readonly reviewStatus: ReviewStatus;
  /** The review's author; null once the account was deleted. */
  readonly reviewAccountId: Id<'Account'> | null;
  readonly productId: Id<'Product'>;
}

/** A photo of the product page's strip: an active photo of a published review. */
export interface StripPhotoRecord {
  readonly publicId: string;
  /** The public id of the review it belongs to, so the page can open that review. */
  readonly reviewPublicId: string;
  readonly width: number;
  readonly height: number;
}

/** The files of a leaving photo, as the sweep removes them. */
export interface LeavingPhoto {
  readonly id: Id<'ReviewPhoto'>;
  readonly keys: readonly string[];
}

/**
 * The photos of reviews (schema `reviews`). Every method runs in the open unit of the use case.
 * Only `active` rows are ever returned to a reader; `deleting` rows are the sweep's.
 */
export interface ReviewPhotoRepository {
  insert(market: MarketContext, photo: NewReviewPhoto): Promise<ReviewPhotoRecord>;

  /** The active photos of these reviews, each review's oldest first. */
  listActiveForReviews(
    market: MarketContext,
    reviewIds: readonly Id<'ProductReview'>[],
  ): Promise<ReadonlyMap<Id<'ProductReview'>, readonly ReviewPhotoRecord[]>>;

  /** An active photo by its public id, with its review's status, author and product; or null. */
  findActiveByPublicId(market: MarketContext, publicId: string): Promise<ReviewPhotoLookup | null>;

  /**
   * Marks photos `deleting` (never served again): one photo, every photo of a review, or every
   * photo of an account's reviews. Answers how many rows moved. Idempotent.
   */
  markDeleting(
    market: MarketContext,
    target:
      | { readonly photoId: Id<'ReviewPhoto'> }
      | { readonly reviewId: Id<'ProductReview'> }
      | { readonly accountId: Id<'Account'> },
    at: Temporal.Instant,
  ): Promise<number>;

  /** How many published reviews of the product have at least one active photo. */
  countPublishedReviewsWithPhotos(market: MarketContext, productId: Id<'Product'>): Promise<number>;

  /** The newest active photos of the product's published reviews, at most `limit`. */
  listStrip(
    market: MarketContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly StripPhotoRecord[]>;

  /** The oldest leaving photos of the Market, at most `limit`, with their file keys. */
  listLeaving(market: MarketContext, limit: number): Promise<readonly LeavingPhoto[]>;

  /** Deletes the rows of leaving photos (their files are already gone); active rows are kept. */
  deleteLeaving(market: MarketContext, photoIds: readonly Id<'ReviewPhoto'>[]): Promise<number>;
}
