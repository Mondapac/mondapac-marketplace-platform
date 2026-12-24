import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { StoreHours } from '../../domain/store-hours';

/** A store's hours as stored. A store that never saved any reads as {@link NO_STORE_HOURS}. */
export interface StoredStoreHours extends StoreHours {
  /** Rises with every change of the hours or the status. */
  readonly version: number;
  /** What a save of the hours must name. */
  readonly hoursVersion: number;
}

export const NO_STORE_HOURS: StoredStoreHours = {
  version: 0,
  hoursVersion: 0,
  week: null,
  specialDays: [],
};

/**
 * `sellers.store_hours` and its three tables (ADR-0064): a store's weekly hours and special days.
 * Every method runs inside the caller's unit and is scoped by the Market and the seller.
 */
export interface StoreHoursRepository {
  /**
   * The hours of up to 100 sellers, with their special days from `from` on. A seller that never
   * saved any, or of another Market, is absent. The caller bounds the list.
   */
  findMany(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.PlainDate,
  ): Promise<ReadonlyMap<Id<'Seller'>, StoredStoreHours>>;

  /**
   * Takes the store's row lock and the next versions of a save of the hours over `expectedVersion`
   * (0: the first save). False when another save came first. What the caller reads afterwards in
   * the unit is what the save is checked against; a refusal rolls the new versions back.
   */
  claim(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: {
      readonly expectedVersion: number;
      readonly by: Id<'Account'>;
      readonly at: Temporal.Instant;
    },
  ): Promise<boolean>;

  /** Puts these hours in the place of all stored ones. Only after {@link claim}, in its unit. */
  replace(market: MarketContext, sellerId: Id<'Seller'>, hours: StoreHours): Promise<void>;
}

export const STORE_HOURS_REPOSITORY = Symbol('STORE_HOURS_REPOSITORY');
