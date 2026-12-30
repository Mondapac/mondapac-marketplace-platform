import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MonthEndChecks, MonthEndSellerBooks } from '../../contracts/month-end.contract';

/** The reads behind the month end facade, in a read-only unit of the caller and of its Market only. */
export interface MonthEndReader {
  /** Null: more than `MAX_MONTH_END_ROWS` sellers or payout movements. */
  sellerBooks(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<MonthEndSellerBooks | null>;
  checks(
    market: MarketContext,
    firstDay: Temporal.PlainDate,
    lastDay: Temporal.PlainDate,
  ): Promise<MonthEndChecks>;
}

export const MONTH_END_READER = Symbol('commission-payouts.MonthEndReader');
