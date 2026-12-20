import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ActivityChangeRequestRecord,
  ActivityChangeRequestStatus,
} from '../../domain/seller-activity-change-request';
import type {
  ActivityAssignment,
  StoredActivityAssignment,
} from '../../domain/seller-business-activities';

/** What the admin queue is filtered by; null is "any". */
export interface ActivityChangeRequestFilter {
  readonly statuses: readonly ActivityChangeRequestStatus[] | null;
  /** A prefix of the store-name key (case-folded), matched on the file's store name key. */
  readonly storeNameKey: string | null;
  /** Requests whose requested or before set names this activity. */
  readonly activityId: Id<'BusinessActivity'> | null;
  readonly sellerId: Id<'Seller'> | null;
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
}

export type ActivityChangeRequestSortKey = 'requested' | 'decided';

export interface ActivityChangeRequestSort {
  readonly key: ActivityChangeRequestSortKey;
  readonly direction: 'asc' | 'desc';
}

/** The decision that closes an open request. */
export interface ActivityChangeRequestDecision {
  readonly status: Exclude<ActivityChangeRequestStatus, 'open'>;
  readonly by: Id<'Account'>;
  readonly at: Temporal.Instant;
  readonly reason: string | null;
}

/**
 * The store of the change requests of approved sellers (business activities v2 phase 3), on
 * `sellers`' own table `seller_activity_change_requests`. Writes run inside the caller's
 * read-write unit; every method is scoped by the Market. A request is never deleted.
 */
export interface SellerActivityChangeRequestRepository {
  /** Inserts an open request at version 1. A second open request of the seller throws (unique). */
  create(
    market: MarketContext,
    entry: {
      readonly id: Id<'SellerActivityChangeRequest'>;
      readonly sellerId: Id<'Seller'>;
      readonly before: StoredActivityAssignment;
      readonly requested: ActivityAssignment;
      readonly note: string;
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<void>;

  /** One request of the Market, or null. */
  findById(
    market: MarketContext,
    id: Id<'SellerActivityChangeRequest'>,
  ): Promise<ActivityChangeRequestRecord | null>;

  /** The seller's open request, or null. */
  findOpen(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<ActivityChangeRequestRecord | null>;

  /** The seller's latest requests, newest first, at most `limit`. */
  latestOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly ActivityChangeRequestRecord[]>;

  /** How many requests the seller made at or after `since`. */
  countSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<number>;

  /**
   * Closes an open request at `version` (compare and set): false when it is no longer open at that
   * version, and nothing changed.
   */
  decide(
    market: MarketContext,
    id: Id<'SellerActivityChangeRequest'>,
    version: number,
    decision: ActivityChangeRequestDecision,
  ): Promise<boolean>;

  /** A page of the queue. */
  page(
    market: MarketContext,
    filter: ActivityChangeRequestFilter,
    sort: ActivityChangeRequestSort,
    offset: number,
    limit: number,
  ): Promise<readonly ActivityChangeRequestRecord[]>;

  /** How many requests match. */
  count(market: MarketContext, filter: ActivityChangeRequestFilter): Promise<number>;

  /** The ids of the matching requests in the sort, at most `limit` (for a file of all matching). */
  ids(
    market: MarketContext,
    filter: ActivityChangeRequestFilter,
    sort: ActivityChangeRequestSort,
    limit: number,
  ): Promise<readonly Id<'SellerActivityChangeRequest'>[]>;

  /** The named requests of the Market (any missing id is absent). */
  byIds(
    market: MarketContext,
    ids: readonly Id<'SellerActivityChangeRequest'>[],
  ): Promise<readonly ActivityChangeRequestRecord[]>;
}

export const SELLER_ACTIVITY_CHANGE_REQUEST_REPOSITORY = Symbol(
  'SELLER_ACTIVITY_CHANGE_REQUEST_REPOSITORY',
);
