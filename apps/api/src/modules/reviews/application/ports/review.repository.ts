import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ModerationFilter,
  ModerationSort,
  ModerationViewCounts,
} from '../../domain/moderation-list';
import type { RecentlyHelpfulReview } from '../../contracts/reviews.facade';
import type { QueueTab } from '../../domain/moderation';
import type { StatsArrivalGroup, StatsReviewFact } from '../../domain/seller-stats';
import type { ReviewStatus, SellerRatingReason, SellerRatingStatus } from '../../domain/rules';
import type { SellerSummary, StarSummary } from '../../domain/summary';
import type {
  SellerReviewFilter,
  SellerReviewSort,
  SellerReviewViewCounts,
} from '../../domain/seller-review-list';

/** One product review row (`reviews.product_reviews`). */
export interface ProductReviewRecord {
  readonly id: Id<'ProductReview'>;
  /** Null once the author's account was deleted ("Former customer"). */
  readonly accountId: Id<'Account'> | null;
  readonly productId: Id<'Product'>;
  /** The offer, seller and seller order of the latest qualifying purchase ("Bought from"). */
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
  /** Null once the author's account is deleted: ordering still ties that order to the person. */
  readonly lastSellerOrderId: Id<'SellerOrder'> | null;
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly locale: string;
  readonly anonymous: boolean;
  readonly status: ReviewStatus;
  /** When the current review was first submitted (reset when the author resubmits after deleting). */
  readonly createdAt: Temporal.Instant;
  readonly editedAt: Temporal.Instant | null;
  readonly publishedAt: Temporal.Instant | null;
  readonly deletedAt: Temporal.Instant | null;
  /** When the latest qualifying purchase was delivered. */
  readonly lastPurchaseAt: Temporal.Instant;
  /** Quick tag codes the buyer tapped (reviews v2 phase 3), in the list's order. */
  readonly tags: readonly string[];
  /**
   * Set while a shop's dispute of an illness keeps the review hidden (status `held`): a moderator
   * has to check it by then. Kept only on a held review; the store clears it with any other status.
   */
  readonly checkDueAt?: Temporal.Instant | null;
}

/** A published review as the public list reads it: with the random id the public sees. */
export interface PublishedReviewRecord extends ProductReviewRecord {
  readonly publicId: string;
  /** How many accounts voted this review helpful. */
  readonly helpfulCount: number;
  /** The shop's published reply (the one that is not superseded, hidden or removed), if any. */
  readonly reply: PublicReplyRecord | null;
}

/** The part of a shop's reply the public list shows. */
export interface PublicReplyRecord {
  readonly sellerId: Id<'Seller'>;
  readonly body: string;
  readonly createdAt: Temporal.Instant;
  readonly editedAt: Temporal.Instant | null;
}

/** A published review looked up by the id the public sees, for a helpful vote. */
export interface PublishedReviewRef {
  readonly id: Id<'ProductReview'>;
  readonly productId: Id<'Product'>;
  readonly sellerId: Id<'Seller'>;
  /** Null once the author's account was deleted. */
  readonly accountId: Id<'Account'> | null;
  readonly helpfulCount: number;
}

/** The star totals of one product that has published reviews (read by search for its ranking). */
export interface ProductRatingTotal {
  readonly productId: Id<'Product'>;
  readonly count: number;
  readonly sum: number;
}

/** One seller rating row (`reviews.seller_ratings`). */
export interface SellerRatingRecord {
  readonly id: Id<'SellerRating'>;
  readonly accountId: Id<'Account'> | null;
  /** Null once the rater's account is deleted (as `lastSellerOrderId` of a review). */
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly sellerId: Id<'Seller'>;
  readonly satisfaction: number;
  /** Null when the Market did not ask the question (reviews v2 phase 0, PR 1b). */
  readonly asDescribed: boolean | null;
  readonly arrivedOk: boolean | null;
  readonly reasonCode: SellerRatingReason | null;
  readonly status: SellerRatingStatus;
  readonly createdAt: Temporal.Instant;
}

export type ModerationActionName =
  | 'auto-hold'
  | 'publish'
  | 'hold'
  | 'hide'
  | 'remove'
  | 'restore'
  | 'author-delete'
  | 'author-edit';

/** A line of the insert-only log of status changes. Never carries the text. */
export interface NewModerationAction {
  readonly id: Id<'ModerationAction'>;
  readonly reviewId: Id<'ProductReview'>;
  /**
   * Null for the system, the automatic checks and the author's own changes: the log is
   * insert-only, so it never holds the author's account id (N11). Only moderators (package 2)
   * are recorded by id.
   */
  readonly actorAccountId: Id<'Account'> | null;
  readonly action: ModerationActionName;
  /** A short code: `submitted`, `auto-check`, `author`. */
  readonly reasonCode: string;
  readonly fromStatus: ReviewStatus | null;
  readonly toStatus: ReviewStatus;
  readonly at: Temporal.Instant;
}

export type SignalSubject = 'product-review' | 'seller-rating';

/** A fact noticed about a review or a rating, as a code (never the text). */
export interface NewSignal {
  readonly id: Id<'ReviewSignal'>;
  readonly subject: SignalSubject;
  readonly subjectId: Id<'ProductReview'> | Id<'SellerRating'>;
  readonly code: string;
  readonly at: Temporal.Instant;
}

/** The queue position of the moderator list: newest submitted first. */
export interface QueueCursor {
  readonly createdAt: Temporal.Instant;
  readonly id: Id<'ProductReview'>;
}

/** A line of the moderator queue: the review, how many reports are open, the signal codes. */
export interface QueueRow {
  readonly review: ProductReviewRecord;
  readonly openReports: number;
  readonly signalCodes: readonly string[];
}

/** One line of a review's history, as the insert-only log holds it (codes only). */
export interface HistoryRow {
  readonly action: ModerationActionName;
  readonly reasonCode: string;
  readonly fromStatus: ReviewStatus | null;
  readonly toStatus: ReviewStatus;
  /** Set for a moderator's action; null for the system and the author's own changes. */
  readonly byModerator: boolean;
  readonly at: Temporal.Instant;
}

/** Everything a moderator sees about one review. No author identity. */
export interface ModerationDetailRecord {
  readonly review: ProductReviewRecord;
  /** Open reports by reason code, e.g. `[{ reasonCode: 'abusive', count: 2 }]`. */
  readonly openReports: readonly { readonly reasonCode: string; readonly count: number }[];
  readonly signalCodes: readonly string[];
  readonly history: readonly HistoryRow[];
}

/** A seller's one public reply to a review (`reviews.review_replies`). */
export interface ReplyRecord {
  readonly id: Id<'ReviewReply'>;
  readonly reviewId: Id<'ProductReview'>;
  readonly sellerId: Id<'Seller'>;
  readonly body: string;
  readonly status: 'published' | 'hidden' | 'removed' | 'superseded';
  readonly createdAt: Temporal.Instant;
  readonly editedAt: Temporal.Instant | null;
}

/** A report of a review by a member of the seller's team (reason code only, never text). */
export interface NewReportRecord {
  readonly id: Id<'ReviewReport'>;
  readonly reviewId: Id<'ProductReview'>;
  readonly reporterAccountId: Id<'Account'>;
  readonly reasonCode: string;
  readonly createdAt: Temporal.Instant;
  /** `open` (the default: in the Reported tab) or `waiting` (a buyer's, below the Market's number). */
  readonly status?: 'open' | 'waiting';
}

/** One line of the seller's review list: the review and the shop's reply, if any. */
export interface SellerReviewRow {
  readonly review: ProductReviewRecord;
  readonly reply: ReplyRecord | null;
}

export type SummarySubject = 'product' | 'seller';

/** A stored (rebuilt) summary; null count means no row. */
export interface StoredStarSummary extends StarSummary {
  readonly rebuiltAt: Temporal.Instant | null;
}
export interface StoredSellerSummary extends SellerSummary {
  readonly rebuiltAt: Temporal.Instant | null;
}

/** The order of the public list: newest published first, or most helpful first (package 5). */
export type ReviewSort = 'recent' | 'helpful';

/**
 * The keyset position of the public list: (published time, id) for `recent`; (votes, published
 * time, id) for `helpful`, which reads `helpfulCount` too.
 */
export interface ReviewCursor {
  readonly publishedAt: Temporal.Instant;
  readonly id: Id<'ProductReview'>;
  readonly helpfulCount: number;
}

/** The keyset position of the seller's list (newest first; no helpful count). */
export type SellerReviewCursor = Pick<ReviewCursor, 'publishedAt' | 'id'>;

/**
 * The store of reviews (schema `reviews`). Every method runs in the open unit of the use case,
 * through the Market-scoped client.
 */
export interface ReviewRepository {
  // ---- product reviews ----------------------------------------------------------------------

  findOwnProductReview(
    market: MarketContext,
    accountId: Id<'Account'>,
    productId: Id<'Product'>,
  ): Promise<ProductReviewRecord | null>;

  /** The account's own review by id, or null: unknown and foreign are one answer. */
  findOwnProductReviewById(
    market: MarketContext,
    accountId: Id<'Account'>,
    reviewId: Id<'ProductReview'>,
  ): Promise<ProductReviewRecord | null>;

  /**
   * Inserts the review unless the account already has one for the product (`ON CONFLICT DO
   * NOTHING`): false when it lost the race, so two concurrent submits make one row.
   */
  insertProductReviewIfAbsent(market: MarketContext, record: ProductReviewRecord): Promise<boolean>;

  /**
   * Writes the changed columns of a review only while it still stands at `expectedStatus`;
   * `stale` writes nothing (another request moved it first).
   */
  saveProductReview(
    market: MarketContext,
    record: ProductReviewRecord,
    expectedStatus: ReviewStatus,
  ): Promise<'saved' | 'stale'>;

  /**
   * Takes the account's review-write lock until the unit ends, so two parallel writes of one
   * account count the daily limit one after the other (`reviews.lock-account`). Call it first,
   * before {@link countSubmissionsSince}, in the read-write unit that writes.
   */
  lockAccount(market: MarketContext, accountId: Id<'Account'>): Promise<void>;

  /**
   * The account's own writes at or after `since`: its submits, edits and deletes of product
   * reviews (counted in the insert-only log, through the review's author) plus its seller ratings.
   */
  countSubmissionsSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<number>;

  /** The account's reviews that are not deleted, newest first, at most `limit`. */
  listOwnProductReviews(
    market: MarketContext,
    accountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly ProductReviewRecord[]>;

  /**
   * For each of the reviews, the reason code of the latest moderator action that hid or removed
   * it (a review with none is left out). Codes only, never text.
   */
  latestHideReasons(
    market: MarketContext,
    reviewIds: readonly Id<'ProductReview'>[],
  ): Promise<ReadonlyMap<Id<'ProductReview'>, string>>;

  /** Among `productIds`, those the account has a live (not deleted-by-author) review of. */
  reviewedProductIds(
    market: MarketContext,
    accountId: Id<'Account'>,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlySet<Id<'Product'>>>;

  /**
   * Published reviews of a product, optionally of one star value; `limit` rows. `recent`: newest
   * first. `helpful`: most votes first, then newest (ties by id, so pages are stable).
   */
  listPublishedProductReviews(
    market: MarketContext,
    productId: Id<'Product'>,
    query: {
      readonly sort: ReviewSort;
      readonly stars: number | null;
      /** Only reviews carrying this quick tag (reviews v2 phase 3); null: all. */
      readonly tag?: string | null;
      /** Only reviews with an active photo (reviews v2 phase 6). */
      readonly withPhotos?: boolean;
      readonly after: ReviewCursor | null;
      readonly limit: number;
    },
  ): Promise<readonly PublishedReviewRecord[]>;

  /**
   * The keyset position of the review the public id names (the last review of the previous page),
   * or null when the product has no such review: the cursor of the public list is that id, so it
   * carries no time and cannot be forged into one.
   */
  findPublicCursor(
    market: MarketContext,
    productId: Id<'Product'>,
    publicId: string,
  ): Promise<ReviewCursor | null>;

  // ---- helpful votes (package 5) ------------------------------------------------------------

  /** The published review the public id names, or null (unknown, not published, other Market). */
  findPublishedByPublicId(
    market: MarketContext,
    publicId: string,
  ): Promise<PublishedReviewRef | null>;

  /** False when the account had already voted (the primary key). The count is kept by triggers. */
  insertHelpfulVote(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** False when the account had no vote on the review. */
  deleteHelpfulVote(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    accountId: Id<'Account'>,
  ): Promise<boolean>;

  /** The current vote count of a review (0 when unknown). */
  readHelpfulCount(market: MarketContext, reviewId: Id<'ProductReview'>): Promise<number>;

  /** The account's votes cast at or after `since` (removed votes are not counted). */
  countHelpfulVotesSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<number>;

  // ---- ratings for search (package 5) -------------------------------------------------------

  /**
   * The stored star totals of products with at least one published review, ordered by product id,
   * after `after`, at most `limit` rows. Read-only; search copies them for its ranking.
   */
  listProductRatingTotals(
    market: MarketContext,
    after: Id<'Product'> | null,
    limit: number,
  ): Promise<readonly ProductRatingTotal[]>;
  // ---- the moderator queue (package 2) -------------------------------------------------------

  /**
   * One page of the queue, newest submitted first, `limit` rows. Tabs: `held` (status held),
   * `reported` (an open report on a review that is not deleted), `actioned` (hidden or removed).
   */
  listModerationQueue(
    market: MarketContext,
    query: { readonly tab: QueueTab; readonly after: QueueCursor | null; readonly limit: number },
  ): Promise<readonly QueueRow[]>;

  /** How many reviews wait in each tab (held, reported, actioned). */
  countModerationQueue(market: MarketContext): Promise<Readonly<Record<QueueTab, number>>>;

  /** The moderation super list: filtered and sorted reviews of the Market, `limit` rows from `offset`. */
  queryModerationList(
    market: MarketContext,
    filter: ModerationFilter,
    sort: ModerationSort,
    offset: number,
    limit: number,
  ): Promise<readonly QueueRow[]>;

  /** How many reviews meet the filter (its view included). */
  countModerationListWhere(market: MarketContext, filter: ModerationFilter): Promise<number>;

  /** The count of each view for the Market, whatever the other filters. */
  moderationViewCounts(market: MarketContext): Promise<ModerationViewCounts>;

  /** The reviews among `reviewIds` that are in any queue view (others are left out). */
  findModerationRowsByIds(
    market: MarketContext,
    reviewIds: readonly Id<'ProductReview'>[],
  ): Promise<readonly QueueRow[]>;

  /** The review by its internal id with its open reports, signals and history, or null. */
  findForModeration(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
  ): Promise<ModerationDetailRecord | null>;

  /**
   * Gives the account's own report of a review another reason and opens it again: one account has
   * one report per review, and a dispute of an illness counts also after an earlier report.
   */
  reopenReport(
    market: MarketContext,
    report: Pick<NewReportRecord, 'reviewId' | 'reporterAccountId' | 'reasonCode'>,
  ): Promise<void>;

  /**
   * Marks the open and waiting reports of a review `actioned` or `dismissed` (the reports table
   * keeps no text), or only those with one reason. Returns how many changed.
   */
  closeOpenReports(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    status: 'actioned' | 'dismissed',
    reasonCode?: string,
  ): Promise<number>;

  /**
   * Makes the disputes of one shop wait for each other until the unit ends, so that the count below
   * holds also when they are sent at once. Call it after the review's own lock, before the count.
   */
  lockSellerDisputes(market: MarketContext, sellerId: Id<'Seller'>): Promise<void>;

  /** How many of the shop's reviews a dispute of an illness hid since then (the daily limit). */
  countDisputedSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<number>;

  // ---- the seller's side (package 4) ---------------------------------------------------------

  /** The shop's published reviews, newest published first, `limit` rows. */
  listSellerReviews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    query: { readonly after: SellerReviewCursor | null; readonly limit: number },
  ): Promise<readonly SellerReviewRow[]>;

  /** The shop's published reviews for the super list: filtered and sorted, `limit` rows from `offset`. */
  querySellerReviews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerReviewFilter,
    sort: SellerReviewSort,
    offset: number,
    limit: number,
  ): Promise<readonly SellerReviewRow[]>;

  /** How many of the shop's published reviews meet the filter. */
  countSellerReviewsWhere(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerReviewFilter,
  ): Promise<number>;

  /** The count of each view for the shop, whatever the filter. */
  sellerReviewViewCounts(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerReviewViewCounts>;

  /**
   * The facts behind the seller's statistics (reviews v2 phase 7): the shop's published reviews
   * published at or after `since`, newest first, at most `limit`, each with the time of the
   * shop's published reply (null when none).
   */
  listSellerStatsReviews(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
    limit: number,
  ): Promise<readonly StatsReviewFact[]>;

  /** The shop's published seller ratings created at or after `since`, grouped by answer and reason. */
  groupSellerArrivalSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<readonly StatsArrivalGroup[]>;

  /** The shop's published reviews among `reviewIds` (others are left out), with their replies. */
  findSellerReviewsByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    reviewIds: readonly Id<'ProductReview'>[],
  ): Promise<readonly SellerReviewRow[]>;

  /** A review of this shop by its internal id (any status) with its reply; null if not the shop's. */
  findSellerReview(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    reviewId: Id<'ProductReview'>,
  ): Promise<SellerReviewRow | null>;

  /**
   * The shop's PUBLISHED reply to a review leaves (becomes `superseded`: history, never shown or
   * edited) because the review moved to another seller or was written again. Replies of
   * `exceptSellerId` are kept (null: none is kept). Hidden and removed replies are a moderator's
   * decision and are not touched. Returns how many.
   */
  supersedeReplies(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
    exceptSellerId: Id<'Seller'> | null,
  ): Promise<number>;

  /**
   * Locks the row of a published review of this shop until the unit ends (a no-op write) and says
   * whether it is still the shop's: false when it moved, is not published or is not the shop's.
   * A reply is written or edited only after this, so it cannot slip in beside a concurrent move.
   */
  lockPublishedReviewOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    reviewId: Id<'ProductReview'>,
  ): Promise<boolean>;

  /** False when the review already has a reply (the unique key): two submits make one reply. */
  insertReplyIfAbsent(market: MarketContext, reply: ReplyRecord): Promise<boolean>;

  /** Writes body and edit time of a reply while it still stands at `expectedBody`'s status. */
  saveReply(market: MarketContext, reply: ReplyRecord): Promise<void>;

  /** False when this account already reported the review (the unique key). */
  insertReportIfAbsent(market: MarketContext, report: NewReportRecord): Promise<boolean>;

  // ---- buyer reports (reviews v2 phase 3) ----------------------------------------------------

  /**
   * Locks the row of a published review until the unit ends (a no-op write), so two buyers'
   * reports of one review are counted one after the other. False when it is no longer published.
   */
  lockPublishedReview(market: MarketContext, reviewId: Id<'ProductReview'>): Promise<boolean>;

  /** How many reports of the review are open (in the queue) and waiting (below the number). */
  reportStateOf(
    market: MarketContext,
    reviewId: Id<'ProductReview'>,
  ): Promise<{ readonly open: number; readonly waiting: number }>;

  /** Opens every waiting report of the review (it reached the Market's number). Returns how many. */
  openWaitingReports(market: MarketContext, reviewId: Id<'ProductReview'>): Promise<number>;

  /** Reports the account made since the instant (its daily limit). */
  countReportsSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<number>;

  // ---- seller ratings -----------------------------------------------------------------------

  /** False when the seller order already has a rating (the unique key). */
  insertSellerRatingIfAbsent(market: MarketContext, record: SellerRatingRecord): Promise<boolean>;

  listOwnSellerRatings(
    market: MarketContext,
    accountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly SellerRatingRecord[]>;

  /**
   * Whether the account already reviewed a product of this seller order (a review it did not
   * delete) or rated the seller order: the review request mail is then not sent (phase 5).
   */
  reviewedSellerOrder(
    market: MarketContext,
    accountId: Id<'Account'>,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<boolean>;

  /**
   * Published reviews with an author that got a helpful vote at or after `since`, with their
   * total helpful count now, in id order after `after` (reviews v2 phase 5b: the "your review
   * helped" notice). Ids and the count only.
   */
  recentlyHelpfulReviews(
    market: MarketContext,
    query: {
      readonly since: Temporal.Instant;
      readonly after: Id<'ProductReview'> | null;
      readonly limit: number;
    },
  ): Promise<readonly RecentlyHelpfulReview[]>;

  /** Among `sellerOrderIds`, those the account already rated. */
  ratedSellerOrderIds(
    market: MarketContext,
    accountId: Id<'Account'>,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlySet<Id<'SellerOrder'>>>;

  // ---- the log and the signals --------------------------------------------------------------

  appendModerationAction(market: MarketContext, action: NewModerationAction): Promise<void>;

  appendSignals(market: MarketContext, signals: readonly NewSignal[]): Promise<void>;

  // ---- summaries (rebuilt, never the source of truth) ---------------------------------------

  readProductSummary(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<StoredStarSummary | null>;

  /**
   * How many published reviews of the product carry each quick tag (reviews v2 phase 3), from the
   * rebuilt counts; a tag no published review carries is left out.
   */
  readTagCounts(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<readonly { readonly tag: string; readonly count: number }[]>;

  readSellerSummary(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<StoredSellerSummary | null>;

  /** The stored star summaries of the products that have one (others are left out). */
  readProductSummaries(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, StoredStarSummary>>;

  /**
   * Whether the author deleted this review while a moderator had hidden or removed it (read from
   * the log): such a review cannot be written again.
   */
  wasDeletedAfterModeration(market: MarketContext, reviewId: Id<'ProductReview'>): Promise<boolean>;

  /**
   * How many other accounts wrote their first review or rating ever, of this seller, since
   * `since`: the "many reviews of one seller from fresh accounts" signal (reviews v2 phase 4).
   * `exceptAccountId` is the author being checked. Counts accounts only; capped at `cap`.
   */
  countFirstTimeReviewersOfSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
    exceptAccountId: Id<'Account'>,
    cap: number,
  ): Promise<number>;

  /**
   * Recomputes the summary row of each subject from the published source rows and stores it
   * (a subject with none is stored as zeros, never deleted). A row whose numbers did not change
   * is not written. Returns how many rows were written.
   */
  rebuildSummaries(
    market: MarketContext,
    subjects: {
      readonly products: readonly Id<'Product'>[];
      readonly sellers: readonly Id<'Seller'>[];
    },
    now: Temporal.Instant,
  ): Promise<number>;

  /**
   * Every subject that has a published source row or a stored summary row (so a subject that
   * lost its last rating is found and goes to zero). Read-only; the rebuild then goes in
   * batches, each in its own unit.
   */
  summarySubjects(market: MarketContext): Promise<{
    readonly products: readonly Id<'Product'>[];
    readonly sellers: readonly Id<'Seller'>[];
  }>;

  // ---- account deletion (N11) ---------------------------------------------------------------

  /**
   * Drops the author link (account id to null) of every review and rating of the account. The
   * rating and the text stay. Returns how many rows were detached.
   */
  detachAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<{ readonly reviews: number; readonly ratings: number }>;

  /**
   * Seller health feed: for each window `[from, to)` (in the order given) how many of the seller's
   * product reviews were published in it (`publishedAt`) and the sum of their 1 to 5 ratings,
   * counted by their status at the time of the call: a review hidden, removed or deleted later no
   * longer counts when the window is read again. A moderator `publish` sets `publishedAt` to the
   * time of that action, so a review published again counts in the window of its last
   * publication. One read for all windows.
   */
  countPublishedForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    windows: readonly ReviewWindow[],
  ): Promise<readonly { readonly reviews: number; readonly starsSum: number }[]>;

  /**
   * Dashboards v2, phase 2: for each window `[from, to)` (in the order given) how many product
   * reviews of the whole Market were published in it (`publishedAt`, counted by their status at the
   * time of the call, like {@link countPublishedForSeller}), how many of each 1 to 5 rating, and
   * the sum of the ratings. Counts only: no text, author, product or seller. One grouped read per
   * window, served by the partial index of published reviews by Market and publication time.
   */
  countPublishedForMarket(
    market: MarketContext,
    windows: readonly ReviewWindow[],
  ): Promise<readonly MarketReviewCount[]>;
}

/** What the admin dashboard counts of the reviews published in one window. */
export interface MarketReviewCount {
  readonly reviews: number;
  readonly starsSum: number;
  /** Reviews of 1, 2, 3, 4 and 5 stars. */
  readonly histogram: readonly [number, number, number, number, number];
}

/** A half-open window of instants: `from` included, `to` excluded. */
export interface ReviewWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

export const REVIEW_REPOSITORY = Symbol('REVIEW_REPOSITORY');

export type { RecentlyHelpfulReview } from '../../contracts/reviews.facade';
