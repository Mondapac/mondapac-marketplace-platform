import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CategoryDifferenceVersion } from '../../domain/category-difference';

type VersionId = Id<'CategoryDifferenceVersion'>;

/** The decisions about the commission differences of categories (ADR-0077). In the caller's open unit. */
export interface CategoryDifferenceRepository {
  /** One writer of the Market at a time, until the unit ends: taken before anything is read. */
  lock(market: MarketContext): Promise<void>;

  /** Every uncancelled version of every category, the first ones included. Throws on a damaged row. */
  live(market: MarketContext): Promise<readonly CategoryDifferenceVersion[]>;

  /** The newest decisions first, cancelled ones included. */
  history(market: MarketContext, limit: number): Promise<readonly CategoryDifferenceVersion[]>;

  /** One version, cancelled or not. */
  find(market: MarketContext, id: VersionId): Promise<CategoryDifferenceVersion | null>;

  /**
   * Adds versions in the given order. The table refuses one that does not follow the version in force
   * (23001) and a second first or second waiting version of a category (23505).
   */
  add(market: MarketContext, versions: readonly CategoryDifferenceVersion[]): Promise<void>;

  /** Cancels a version once; false when it was cancelled already. The table refuses a started one. */
  cancel(
    market: MarketContext,
    id: VersionId,
    cancelled: NonNullable<CategoryDifferenceVersion['cancelled']>,
  ): Promise<boolean>;

  /** Decisions, cancelled or not, that start after `since`: every waiting one is among them. */
  recent(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<readonly CategoryDifferenceVersion[]>;

  /** Uncancelled versions with a start not after `now` whose start was not recorded yet, oldest first. */
  startedUnrecorded(
    market: MarketContext,
    now: Temporal.Instant,
  ): Promise<readonly CategoryDifferenceVersion[]>;

  /** Records that a version started; false when another run did. */
  recordStart(market: MarketContext, id: VersionId, at: Temporal.Instant): Promise<boolean>;
}

export const CATEGORY_DIFFERENCE_REPOSITORY = Symbol('CATEGORY_DIFFERENCE_REPOSITORY');
