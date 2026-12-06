import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

export type ReviewsFacadeFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** Reviews are off in this Market (the default until an admin switches them on). */
  | { readonly code: 'reviews.disabled' }
  /** The Market has no review settings or a read failed: callers fail closed. */
  | { readonly code: 'reviews.unavailable' };

/** The stars of a product, across sellers (owner decision N3). */
export interface ProductRatingSummary {
  readonly productId: Id<'Product'>;
  readonly count: number;
  /** Hundredths of a star (433 is 4.33); null while there is no review. */
  readonly averageTimes100: number | null;
  /** Reviews of 1, 2, 3, 4 and 5 stars. */
  readonly histogram: readonly [number, number, number, number, number];
  /** A product summary is shown from the first review. */
  readonly shown: boolean;
  /**
   * The reasons a signed-in buyer may pick to report a review (reviews v2 phase 3); empty while the
   * Market's buyer reports are off, so the page shows no Report button.
   */
  readonly reportReasons: readonly string[];
  /**
   * Phase 3: how many published reviews carry each quick tag the Market offers (only tags with a
   * review, in the list's order), and the offered tags (empty: quick tags are off).
   */
  readonly tagCounts: readonly { readonly tag: string; readonly count: number }[];
  readonly quickTags: readonly string[];
  /**
   * Phase 6: photos. `uploads` is how many photos the review form offers per review (0 while
   * photos are off); `reviewsWithPhotos` counts the published reviews with a photo (the "With
   * photos" filter); `strip` is the newest photos of the published reviews, for the strip above
   * the list. Both are empty while photos are off.
   */
  readonly photos: {
    readonly uploads: number;
    readonly reviewsWithPhotos: number;
    readonly strip: readonly {
      readonly id: string;
      readonly reviewId: string;
      readonly width: number;
      readonly height: number;
    }[];
  };
}

/** A seller's rated-order summary (owner decision N8): the web decides from `count`. */
export interface SellerRatingSummary {
  readonly sellerId: Id<'Seller'>;
  /** Rated seller orders. */
  readonly count: number;
  /** The Market's minimum of rated seller orders before the summary is meant to be shown. */
  readonly minimumCount: number;
  readonly meetsMinimum: boolean;
  /**
   * Everything below is null until the seller has the Market minimum of rated seller orders: a
   * summary of one to nine ratings would show a seller what a single buyer answered.
   */
  readonly averageTimes100: number | null;
  readonly histogram: readonly [number, number, number, number, number] | null;
  /** Shares in basis points (10000 is all); null while there is no rating. */
  readonly satisfiedBps: number | null;
  readonly asDescribedBps: number | null;
  readonly arrivedOkBps: number | null;
}

/** What the seller health feed gets for one window. */
export interface SellerReviewCount {
  /** Reviews of the seller published in the window and still published. */
  readonly reviews: number;
  /** The sum of their 1 to 5 ratings. */
  readonly starsSum: number;
}

/** The reviews the whole Market published in one window, for the admin dashboard. */
export interface MarketReviewCount {
  /** Reviews published in the window and still published. */
  readonly reviews: number;
  /** The sum of their 1 to 5 ratings. */
  readonly starsSum: number;
  /** Reviews of 1, 2, 3, 4 and 5 stars. */
  readonly histogram: readonly [number, number, number, number, number];
}

/** The star totals of one product that has published reviews: `count` reviews adding up to `sum` stars. */
export interface ProductRatingTotal {
  readonly productId: Id<'Product'>;
  readonly count: number;
  readonly sum: number;
}

/** A page of {@link ProductRatingTotal}, ordered by product id; `next` is the cursor of the following page. */
export interface ProductRatingTotalsPage {
  readonly items: readonly ProductRatingTotal[];
  /** The `after` of the next call, or null on the last page. */
  readonly next: Id<'Product'> | null;
}

/** The most totals one call returns. */
export const MAX_RATING_TOTALS_PAGE = 1000;

/**
 * The public facade of `reviews`. Every method takes the caller's `CallContext` first, unchanged,
 * and is a thin call of one use case, so the gate runs. Other modules inject
 * {@link REVIEWS_FACADE}; they never read reviews' tables. Every answer is `reviews.disabled`
 * while reviews are off in the Market, except `detachAuthor` (see there).
 */
export interface ReviewsFacade {
  /** The stars of a product (rule `anonymous`). In-process. */
  productSummary(
    context: CallContext,
    productId: Id<'Product'>,
  ): Promise<Result<ProductRatingSummary, ReviewsFacadeFailure>>;

  /** A seller's rated-order summary (rule `anonymous`). In-process. */
  sellerSummary(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<SellerRatingSummary, ReviewsFacadeFailure>>;

  /**
   * The seller health feed (rule `system`): for each window `[from, to)` a seller's reviews
   * published in it and their stars, counted by status now, in one read (at most 8 windows). The
   * caller works the windows out in the seller's own zone (ADR-0005). Counters only; no text, no
   * author.
   */
  sellerReviewCounts(
    context: CallContext,
    sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<Result<readonly SellerReviewCount[], ReviewsFacadeFailure>>;

  /**
   * The review numbers of the admin dashboard (dashboards v2, phase 2): for each window `[from, to)`
   * the reviews of the whole Market published in it, their stars and how many of each rating
   * (at most 4 windows). Counts only: no text, author, product or seller. Key
   * `reviews.settings.view`, a platform admin acting as themselves; `reviews.disabled` while
   * reviews are off. The caller works the windows out in the Market's zone (ADR-0005).
   */
  marketReviewCounts(
    context: CallContext,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<Result<readonly MarketReviewCount[], ReviewsFacadeFailure>>;

  /**
   * The star totals of every product with a published review, a page at a time in product-id
   * order (rule `system`). Search copies them for its staged rating boost. Answers
   * `reviews.disabled` while reviews are off, which is how the boost goes away with the switch.
   * `limit` defaults to and is at most {@link MAX_RATING_TOTALS_PAGE}.
   */
  productRatingTotals(
    context: CallContext,
    request: { readonly after?: Id<'Product'> | null; readonly limit?: number },
  ): Promise<Result<ProductRatingTotalsPage, ReviewsFacadeFailure>>;

  /**
   * A deleted account's reviews and ratings lose their author link and stay as "Former
   * customer" (owner decision N11). Rule `system`; idempotent. It works whether reviews are on or
   * off: erasure does not wait for a switch. Identity's account deletion is not wired to it yet.
   */
  detachAuthor(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly reviews: number; readonly ratings: number }, ReviewsFacadeFailure>>;

  /**
   * Whether the buyer of a delivered seller order may still be asked for a review, for the "How
   * was your order?" mail (reviews v2 phase 5). Rule `system`. `closed` while reviews are not `on`
   * (also when off: no `reviews.disabled` here) or the review window has passed.
   */
  sellerOrderReviewState(
    context: CallContext,
    request: {
      readonly accountId: Id<'Account'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
      readonly deliveredAt: Temporal.Instant;
    },
  ): Promise<Result<SellerOrderReviewState, ReviewsFacadeFailure>>;

  /**
   * The published reviews with an author that got a helpful vote at or after `since`, with their
   * helpful count now, a page in id order (reviews v2 phase 5b: the buyer's "your review was
   * marked helpful" notice). Rule `system`. An empty page while reviews are not `on`.
   */
  recentlyHelpfulReviews(
    context: CallContext,
    request: {
      readonly since: Temporal.Instant;
      readonly after?: Id<'ProductReview'> | null;
      readonly limit?: number;
    },
  ): Promise<Result<RecentlyHelpfulPage, ReviewsFacadeFailure>>;
}

/** A published review voted helpful lately (reviews v2 phase 5b): ids and its count now. */
export interface RecentlyHelpfulReview {
  readonly reviewId: Id<'ProductReview'>;
  readonly productId: Id<'Product'>;
  readonly accountId: Id<'Account'>;
  readonly helpfulCount: number;
}

export interface RecentlyHelpfulPage {
  readonly items: readonly RecentlyHelpfulReview[];
  /** The `after` of the next call, or null on the last page. */
  readonly next: Id<'ProductReview'> | null;
}

/** The most reviews one call returns. */
export const MAX_RECENTLY_HELPFUL_PAGE = 500;

/**
 * `open`: no review or rating of the seller order yet and the window is open; `reviewed`: the
 * buyer rated it or reviewed a product of it; `closed`: reviews not `on`, or the window passed.
 */
export type SellerOrderReviewState = 'open' | 'reviewed' | 'closed';

/** Nest token of the {@link ReviewsFacade}, provided and exported by `ReviewsModule`. */
export const REVIEWS_FACADE = Symbol('REVIEWS_FACADE');
