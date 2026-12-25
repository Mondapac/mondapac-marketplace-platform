import type { CallContext, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { StoreHoursLimits } from '../../domain/store-hours';

/** What a store picks its special days from; nothing here is a day of the store yet. */
export interface SpecialDayCalendar {
  readonly holidays: readonly {
    readonly date: Temporal.PlainDate;
    readonly name: string;
    /** For the store's own eyes, for example "Brisbane area only". */
    readonly note: string | null;
  }[];
  /** Days whose date moves: names only, the store gives the dates. */
  readonly occasions: readonly string[];
}

/**
 * The Market's limits of store hours and status (ADR-0064 decision 10), as the admin set them. Null
 * when they cannot be read or the Market has no sellers. Read before a unit, never inside one.
 */
export interface StoreHoursLimitsPolicy {
  limits(context: CallContext): Promise<StoreHoursLimits | null>;
  /** The public holidays of one zone between two dates, both included, by date. */
  calendar(
    market: MarketContext,
    zone: string,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): SpecialDayCalendar;
}

export const STORE_HOURS_LIMITS_POLICY = Symbol('STORE_HOURS_LIMITS_POLICY');
