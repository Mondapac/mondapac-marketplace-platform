import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CreatableType } from '../../domain/promotion';
import type { ReviewRejection } from '../../domain/review-rejection';

export const REVIEW_REASONS = ['NEW_SELLER', 'HIGH_DISCOUNT', 'POST_REVIEW'] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];
export const REVIEW_STATUSES = ['OPEN', 'APPROVED', 'REJECTED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface ReviewEntry {
  readonly id: Id<'PromotionReview'>;
  readonly promotionId: Id<'Promotion'>;
  readonly sellerId: Id<'Seller'>;
  readonly reason: ReviewReason;
  readonly status: ReviewStatus;
  readonly openedAt: Temporal.Instant;
  readonly decidedAt: Temporal.Instant | null;
  /** Why it was rejected; null on any other entry and on entries rejected before reasons existed. */
  readonly rejection: ReviewRejection | null;
}

export type ReviewSort = 'OPENED' | 'DECIDED' | 'STARTS';

/** What the queue's super list asks for; every filter given must hold. */
export interface ReviewSearch {
  /** Part of the promotion's name, or the start of its code. */
  readonly text: string | null;
  /** Null: entries in any state. */
  readonly status: ReviewStatus | null;
  readonly reasons: readonly ReviewReason[];
  readonly types: readonly CreatableType[];
  readonly sellerId: Id<'Seller'> | null;
  readonly onlyIds: readonly Id<'PromotionReview'>[] | null;
  readonly sort: ReviewSort;
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
}

/** The admin review queue of seller promotions (`promotions.promotion_reviews`). */
export interface ReviewQueueRepository {
  /**
   * Opens an entry. A promotion has at most one open entry: when it already has one, that entry
   * takes the new reason and the new `openedAt` (the seller changed the promotion again, and the
   * admin must look at it as it is now); its id and seller stay.
   */
  open(market: MarketContext, entry: ReviewEntry): Promise<void>;
  find(market: MarketContext, id: Id<'PromotionReview'>): Promise<ReviewEntry | null>;
  /** Oldest first. */
  listOpen(market: MarketContext, limit: number): Promise<readonly ReviewEntry[]>;
  /** The promotions that have an OPEN entry, and how many entries are open. */
  openSummary(
    market: MarketContext,
  ): Promise<{ readonly count: number; readonly promotionIds: readonly Id<'Promotion'>[] }>;
  decide(
    market: MarketContext,
    id: Id<'PromotionReview'>,
    status: 'APPROVED' | 'REJECTED',
    at: Temporal.Instant,
    by: Id<'Account'>,
    rejection: ReviewRejection | null,
  ): Promise<void>;
  /** One page of the entries a search matches, and how many it matches in all. */
  search(
    market: MarketContext,
    search: ReviewSearch,
  ): Promise<{ readonly entries: readonly ReviewEntry[]; readonly total: number }>;
  /** How many entries of each state match, whatever the search's own `status`. */
  countByStatus(
    market: MarketContext,
    search: ReviewSearch,
  ): Promise<ReadonlyMap<ReviewStatus, number>>;
  /** The sellers with an entry in the queue, open or decided, at most `limit`, by id. */
  sellers(market: MarketContext, limit: number): Promise<readonly Id<'Seller'>[]>;
  /** The open entry of each of these promotions that has one. */
  openOf(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, Id<'PromotionReview'>>>;
  /** Why each of these promotions was rejected; one without a recorded reason is absent. */
  rejectionsOf(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, ReviewRejection>>;
}

export const REVIEW_QUEUE_REPOSITORY = Symbol('PROMOTIONS_REVIEW_QUEUE_REPOSITORY');
