import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  CustomerDirectoryEntry,
  CustomerOrderFacts,
  CustomerStatsEntry,
} from '../../domain/customer-read-models';

/**
 * The customers read models (`customers.customer_directory` and `customers.customer_stats`).
 * Every method runs in the open unit of the use case, scoped by the Market.
 */
export interface CustomerReadModelRepository {
  /** Inserts or replaces the directory row of one customer. */
  upsertDirectory(
    market: MarketContext,
    entry: CustomerDirectoryEntry,
    now: Temporal.Instant,
  ): Promise<void>;

  hasDirectory(market: MarketContext, accountId: Id<'Account'>): Promise<boolean>;

  /** When the customer signed up, from the directory row; null when there is no row. */
  signedUpAtOf(market: MarketContext, accountId: Id<'Account'>): Promise<Temporal.Instant | null>;

  /** Inserts or replaces the stats row of one customer. */
  upsertStats(
    market: MarketContext,
    entry: CustomerStatsEntry,
    now: Temporal.Instant,
  ): Promise<void>;

  /**
   * Gives a customer who has no stats row an all-zero one (no orders), and leaves an existing row
   * untouched, so every directory row has a stats row and the list sorts by order count and
   * spent put never-ordered customers where zero belongs.
   */
  ensureStats(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void>;

  /**
   * Brings the customer's recent orders and marks in line with `facts`, in the unit that wrote their
   * directory row (its lock orders two writers). The recent orders are replaced; a mark is added or
   * moved to a newer order and never taken away before `keepSince`, because an area or a category
   * that can no longer be worked out was still true. Nothing is written when nothing changed.
   */
  recordOrderFacts(
    market: MarketContext,
    facts: CustomerOrderFacts,
    keepSince: Temporal.Instant,
  ): Promise<void>;

  /** Removes every customer's recent orders and marks from before `before` (the year they are kept). */
  dropOrderFactsBefore(market: MarketContext, before: Temporal.Instant): Promise<void>;

  /** The stats row of one customer, or null when it has none. */
  findStats(market: MarketContext, accountId: Id<'Account'>): Promise<CustomerStatsEntry | null>;

  /** A keyset page of the account ids that have a directory row, ascending, after `after`. */
  directoryIds(
    market: MarketContext,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly Id<'Account'>[]>;

  /**
   * The active customers whose last order was from `from` until before `to`, by account id, after
   * `after`. `leaving` marks one whose account deletion is asked for and not cancelled.
   */
  lastOrderedPage(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<
    readonly {
      readonly accountId: Id<'Account'>;
      readonly lastOrderAt: Temporal.Instant;
      readonly leaving: boolean;
    }[]
  >;

  /**
   * Removes everything the module keeps about one customer (account erasure, or an account
   * identity no longer has): the read model rows and, since phase 2, the timeline, the admin
   * notes and the group memberships.
   */
  removeAllOf(market: MarketContext, accountId: Id<'Account'>): Promise<void>;
}

export const CUSTOMER_READ_MODEL_REPOSITORY = Symbol('CUSTOMER_READ_MODEL_REPOSITORY');
