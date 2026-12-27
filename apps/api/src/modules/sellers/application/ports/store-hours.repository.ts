import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { StoreBreakHistory } from '../../domain/selling-spans';
import type { StoreHours } from '../../domain/store-hours';
import type { ClosedDays } from '../../domain/store-schedule';
import type { PastPause } from '../../domain/store-pauses';
import type { PauseReason, StoredClosedDays, StoredShortStatus } from '../../domain/store-status';

/** A store's hours as stored. A store that never saved any reads as {@link NO_STORE_HOURS}. */
export interface StoredStoreHours extends StoreHours {
  /** Rises with every change of the hours or the status. */
  readonly version: number;
  /** What a save of the hours must name. */
  readonly hoursVersion: number;
  /** The open status rows; one that has passed by itself stays here until the next is set. */
  readonly shortStatus: StoredShortStatus | null;
  readonly closedDays: StoredClosedDays | null;
}

/** The open status rows of a store alone. */
export type StoredOpenStatus = Pick<StoredStoreHours, 'shortStatus' | 'closedDays'>;

/** Who sets or ends something, and when. */
export interface StoreHoursStamp {
  readonly by: Id<'Account'>;
  readonly at: Temporal.Instant;
}

/** A status to write; which fields each kind has is the domain's. */
export type NewStoreStatus = { readonly id: Id<'StoreStatusPeriod'> } & (
  | {
      readonly kind: 'busy';
      readonly startsAt: Temporal.Instant;
      readonly until: Temporal.Instant;
      readonly extraMinutes: number;
    }
  | {
      readonly kind: 'paused';
      readonly startsAt: Temporal.Instant;
      readonly until: Temporal.Instant;
      readonly reason: PauseReason;
    }
  | ({ readonly kind: 'closed' } & ClosedDays)
);

export const NO_STORE_HOURS: StoredStoreHours = {
  version: 0,
  hoursVersion: 0,
  week: null,
  specialDays: [],
  shortStatus: null,
  closedDays: null,
};

/**
 * `sellers.store_hours` and the tables under it (ADR-0064): a store's weekly hours, special days and
 * status.
 * Every method runs inside the caller's unit and is scoped by the Market and the seller.
 */
export interface StoreHoursRepository {
  /**
   * The hours of up to 100 sellers, with their special days from `from` on. A seller that never
   * saved any, or of another Market, is absent. The caller bounds the list. A seller whose stored
   * rows do not agree with each other is `unreadable`; it never fails the others of the list.
   */
  findMany(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.PlainDate,
  ): Promise<ReadonlyMap<Id<'Seller'>, StoredStoreHours | 'unreadable'>>;

  /**
   * The open status rows of up to 100 sellers, without their hours. A seller without one, or of
   * another Market, is absent. The caller bounds the list. One that has passed by itself is here
   * until the next is set.
   */
  openStatuses(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, StoredOpenStatus>>;

  /**
   * The pauses of one store that ran after `from`, newest first: at most `limit`. Ended ones stay as
   * history, so this is the only read that looks at them.
   */
  pausesSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    from: Temporal.Instant,
    limit: number,
  ): Promise<readonly PastPause[]>;

  /**
   * What stopped the orders of up to 100 sellers after `from`, ended or still to come: pauses, closed
   * days, and special days without an opening. A seller without any, or of another Market, is absent;
   * one with more pauses and closings than a buyer's page may load is `too-many`, for itself alone.
   */
  breaksSince(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, StoreBreakHistory | 'too-many'>>;

  /**
   * Takes the store's row lock and the next versions of a save of the hours over `expectedVersion`
   * (0: the first save). False when another save came first. What the caller reads afterwards in
   * the unit is what the save is checked against; a refusal rolls the new versions back.
   */
  claim(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: StoreHoursStamp & { readonly expectedVersion: number },
  ): Promise<boolean>;

  /**
   * Puts these hours in the place of the stored ones. Special days before `from` are not touched: they
   * stay as history (`breaksSince`), so `hours` holds none of them. Only after {@link claim}, in its
   * unit.
   */
  replace(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    hours: StoreHours,
    from: Temporal.PlainDate,
  ): Promise<void>;

  /**
   * Takes the store's row lock for a change of its status and raises `version`; `hoursVersion` and
   * an open Opening hours page stay as they are.
   */
  claimStatus(market: MarketContext, sellerId: Id<'Seller'>, stamp: StoreHoursStamp): Promise<void>;

  /** Only after {@link claimStatus}, in its unit, with the open row of its group ended before. */
  addStatus(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    status: NewStoreStatus,
    stamp: StoreHoursStamp,
  ): Promise<void>;

  /** Ends one open row; `by` null: it had passed by itself. False when it is not open here. */
  endStatus(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'StoreStatusPeriod'>,
    end: { readonly at: Temporal.Instant; readonly by: Id<'Account'> | null },
  ): Promise<boolean>;
}

export const STORE_HOURS_REPOSITORY = Symbol('STORE_HOURS_REPOSITORY');
