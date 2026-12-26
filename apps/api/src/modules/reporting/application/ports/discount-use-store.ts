import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { DiscountTotals, PromotionTotals } from '../../domain/discount-cost';
import type { DiscountUseRow } from '../../domain/discount-use';
import type { MarketDay } from '../../domain/facts';
import type { BuyerCounts } from '../../domain/new-buyers';
import type { DayRange } from '../../domain/period';
import type { DiscountSales } from '../../domain/running-discounts';

/** The rows of one order with the moment they were read and the Market day it was paid on. */
export interface DiscountUseFact {
  readonly orderId: string;
  readonly rows: readonly DiscountUseRow[];
  readonly confirmedDay: MarketDay;
  readonly readAt: Temporal.Instant;
}

/** The discount uses (table `reporting.discount_uses`). Inside the caller's unit, in its Market. */
export interface DiscountUseStore {
  /**
   * Writes the rows of each order once; a later read changes only what was given back since. Throws
   * `ReportingFactConflict` when a stored row says something else about what never changes.
   */
  put(market: MarketContext, facts: readonly DiscountUseFact[]): Promise<void>;
}

export const DISCOUNT_USE_STORE = Symbol('reporting.DiscountUseStore');

/** What the own rows of a range add up to; which promotions need a code is promotions' to say. */
export type RecordedTotals = Omit<DiscountTotals, 'codes' | 'points'> & {
  /** The kind `promotion` of `byKind`, promotion by promotion. */
  readonly promotions: readonly PromotionTotals[];
};

/** One order's use of one discount. */
export interface DiscountUseRef {
  readonly orderId: string;
  readonly key: string;
}

/** The figures of Analytics > Marketing. Read-only, scoped to the Market and one currency. */
export interface MarketingReader {
  /** Whether the uses from before the table are all in: until then a sum over them is short. */
  historyRead(market: MarketContext): Promise<boolean>;
  /** What the discounts of the orders paid in the range cost. */
  discountTotals(market: MarketContext, currency: string, range: DayRange): Promise<RecordedTotals>;
  /** How many of these uses are recorded and still stand, and what they cost after refunds. */
  costOfUses(
    market: MarketContext,
    currency: string,
    range: DayRange,
    uses: readonly DiscountUseRef[],
  ): Promise<{ readonly uses: number; readonly amount: bigint }>;
  /** The orders, sales and cost of every discount used in the range; released uses are left out. */
  salesByDiscount(
    market: MarketContext,
    currency: string,
    range: DayRange,
  ): Promise<readonly DiscountSales[]>;
  /** The buyers whose first order was paid in the range, and its seller orders by first or repeat. */
  buyerCounts(market: MarketContext, currency: string, range: DayRange): Promise<BuyerCounts>;
}

export const MARKETING_READER = Symbol('reporting.MarketingReader');
