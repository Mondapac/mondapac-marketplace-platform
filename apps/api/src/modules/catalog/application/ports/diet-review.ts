import type { AttributeValues, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  DietReview,
  DietReviewDecision,
  DietReviewReason,
  DietReviewStatus,
} from '../../domain/diet-review';
import type { FoodVerificationState } from '../../domain/food-verification';
import type { DietReport, DietReportSummary } from '../../domain/diet-report';
import type { QueueTextSearch } from './own-catalog.reader';

/** The filters of the Diet review list; absent means no filter. */
export interface DietReviewFilter {
  /** Rows in this status; absent is every status (`all`). */
  readonly status?: DietReviewStatus;
  /** Rows that carry any of these reasons. */
  readonly reasons?: readonly DietReviewReason[];
  /** One seller's products. */
  readonly sellerId?: Id<'Seller'>;
  /** Only PLATFORM products (`platform`) or only SELLER products (`seller`). */
  readonly scope?: 'platform' | 'seller';
  /** Opened at or after this instant (inclusive). */
  readonly openedFrom?: Temporal.Instant | null;
  /** Opened before this instant (exclusive). */
  readonly openedTo?: Temporal.Instant | null;
  /** The product code, the product's published name or a matching store (`q`). */
  readonly search?: QueueTextSearch;
}

export interface DietReviewPage {
  readonly sort: 'opened' | 'decided';
  readonly direction: 'asc' | 'desc';
  readonly offset: number;
  readonly limit: number;
}

/**
 * The Diet review rows (`catalog.product_diet_reviews`). Every statement takes the caller's Market
 * and runs in the caller's unit. Rows are never deleted.
 */
export interface DietReviewRepository {
  /**
   * Inserts a new open row; the partial unique refuses a second open one per product: then
   * `StaleAggregateError`, and the caller asks again.
   */
  insert(market: MarketContext, review: DietReview): Promise<void>;

  /** One `UPDATE ... WHERE id AND version`; false when no row moved (another unit won). */
  save(market: MarketContext, review: DietReview): Promise<boolean>;

  findOpenByProduct(market: MarketContext, productId: Id<'Product'>): Promise<DietReview | null>;

  /** The row in this Market, or null: another Market's id is not found. */
  findById(market: MarketContext, id: Id<'DietReview'>): Promise<DietReview | null>;

  /**
   * The latest admin decision (approved or rejected, by decision time) on a row of this product
   * with this facts fingerprint, or null when none was decided.
   */
  latestDecision(
    market: MarketContext,
    productId: Id<'Product'>,
    factsHash: string,
  ): Promise<DietReviewDecision | null>;

  list(
    market: MarketContext,
    page: DietReviewPage,
    filter: DietReviewFilter,
  ): Promise<readonly DietReview[]>;

  count(market: MarketContext, filter: DietReviewFilter): Promise<number>;

  /** The rows of these ids in the Market (unknown ids are left out), one statement. */
  findManyByIds(
    market: MarketContext,
    ids: readonly Id<'DietReview'>[],
  ): Promise<readonly DietReview[]>;

  /**
   * The owning sellers of the rows in a status (absent: every status), sorted, at most `limit`:
   * the seller filter's options. PLATFORM rows have none.
   */
  sellerIds(
    market: MarketContext,
    status: DietReviewStatus | undefined,
    limit: number,
  ): Promise<readonly Id<'Seller'>[]>;
}
export const DIET_REVIEW_REPOSITORY = Symbol('CATALOG_DIET_REVIEW_REPOSITORY');

/** What the queue reads of a product's published revision. */
export interface DietReviewSource {
  readonly productId: Id<'Product'>;
  readonly ownerSellerId: Id<'Seller'> | null;
  readonly revisionId: Id<'ProductRevision'>;
  readonly attributeValues: AttributeValues;
}

/** The facts of the products a Diet review row shows (the list and the view). */
export interface DietReviewProductFacts {
  readonly productCode: string;
  /** The published name in the asked locale, or null. */
  readonly name: string | null;
  /** The attribute values of the row's revision (its facts), or null when unreadable. */
  readonly attributeValues: AttributeValues | null;
  /**
   * The accounts behind the row's revision (author and, acting as, the admin behind it); null
   * when the revision could not be read (a decision is then refused: fail closed).
   */
  readonly authorAccountIds: readonly Id<'Account'>[] | null;
}

/** Reads of products for the Diet review queue, in the caller's unit; no join across modules. */
export interface DietReviewSourceReader {
  /** The product's current published revision and its values, or null (none, or another Market). */
  published(market: MarketContext, productId: Id<'Product'>): Promise<DietReviewSource | null>;

  /** Per row: the product code, the name and the facts of the revision the row is about. */
  rowFacts(
    market: MarketContext,
    rows: readonly {
      readonly productId: Id<'Product'>;
      readonly revisionId: Id<'ProductRevision'>;
    }[],
    locale: string,
  ): Promise<ReadonlyMap<Id<'ProductRevision'>, DietReviewProductFacts>>;
}
export const DIET_REVIEW_SOURCE_READER = Symbol('CATALOG_DIET_REVIEW_SOURCE_READER');

/**
 * The keyed draw of the Diet review sample: a bucket of 0 to 9,999 from HMAC-SHA-256 under a key
 * derived from the catalog stack secret, over the Market, the product and the facts fingerprint.
 * The same facts always draw the same way; the key is never a panel setting and never logged.
 */
export interface DietReviewSampler {
  bucketOf(market: MarketContext, productId: Id<'Product'>, factsHash: string): number;
}
export const DIET_REVIEW_SAMPLER = Symbol('CATALOG_DIET_REVIEW_SAMPLER');

/**
 * The "last verified" dates of products' food facts (`catalog.product_food_verifications`), in the
 * caller's unit. One row per product; never deleted.
 */
export interface FoodVerificationRepository {
  find(market: MarketContext, productId: Id<'Product'>): Promise<FoodVerificationState | null>;

  /**
   * Writes `next`: an insert at version 1, else one `UPDATE ... WHERE version = next.version - 1`.
   * False when another unit wrote first (the caller asks again).
   */
  save(market: MarketContext, next: FoodVerificationState): Promise<boolean>;

  /**
   * The yearly reminder's scan: products of a seller (SELLER scope, published) whose verification
   * is at or before `verifiedBefore` and not reminded yet, oldest first, at most `limit`.
   */
  listDue(
    market: MarketContext,
    verifiedBefore: Temporal.Instant,
    limit: number,
  ): Promise<readonly Id<'Product'>[]>;
}
export const FOOD_VERIFICATION_REPOSITORY = Symbol('CATALOG_FOOD_VERIFICATION_REPOSITORY');

/**
 * The buyer reports of a mistake in food facts (`catalog.product_diet_reports`), in the caller's
 * unit. Insert-only: a report is never changed or deleted.
 */
export interface DietReportRepository {
  /** Inserts a report; false when this account already reported these facts of the product. */
  insert(market: MarketContext, report: DietReport): Promise<boolean>;

  /** Whether this account already reported these facts of the product. */
  exists(
    market: MarketContext,
    productId: Id<'Product'>,
    factsHash: string,
    accountId: Id<'Account'>,
  ): Promise<boolean>;

  /** The account's reports in this Market at or after `since` (the daily cap). */
  countSince(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<number>;

  /**
   * How many reports each row holds, per reason, whether one reopened an approval, and how many
   * came from accounts with at least `frequent.reports` reports at or after `frequent.since`
   * (rows without a report are left out).
   */
  summaries(
    market: MarketContext,
    reviewIds: readonly Id<'DietReview'>[],
    frequent: { readonly reports: number; readonly since: Temporal.Instant },
  ): Promise<ReadonlyMap<Id<'DietReview'>, DietReportSummary>>;

  /**
   * Account erasure: removes the account id from every report of the account in this Market (the
   * reason codes stay); answers how many reports it changed. Safe to run twice.
   */
  forgetAccount(market: MarketContext, accountId: Id<'Account'>): Promise<number>;

  /**
   * The retention purge: deletes at most `limit` reports made before `before`, oldest first;
   * answers how many it deleted.
   */
  purgeBefore(market: MarketContext, before: Temporal.Instant, limit: number): Promise<number>;
}
export const DIET_REPORT_REPOSITORY = Symbol('CATALOG_DIET_REPORT_REPOSITORY');
