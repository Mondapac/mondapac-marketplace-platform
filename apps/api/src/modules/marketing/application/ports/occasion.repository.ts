import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MarketOccasion } from '../../domain/occasion-list';

/** An occasion as an admin saved it. */
export interface OccasionRecord extends MarketOccasion {
  readonly id: Id<'Occasion'>;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** The occasions admins added to a Market or changed, one row per key. */
export interface OccasionRepository {
  /** All of them, removed ones too, the first added first. */
  all(market: MarketContext): Promise<readonly OccasionRecord[]>;
  /**
   * Version 1 is written as a new row, a later one over the row of `version - 1`. `false`: another
   * change was faster and nothing was written.
   */
  save(market: MarketContext, record: OccasionRecord): Promise<boolean>;
  /** How many campaigns have each occasion, by key; one no campaign has is absent. */
  campaignCounts(market: MarketContext): Promise<ReadonlyMap<string, number>>;
}

export const OCCASION_REPOSITORY = Symbol('MARKETING_OCCASION_REPOSITORY');
