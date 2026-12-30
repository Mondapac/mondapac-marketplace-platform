import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketDay } from '../../domain/facts';
import type { MonthEndBooks } from '../../domain/month-end-books';

/**
 * The parts of a month end package that are reporting's own facts (accounting 3.2), each on the day it
 * happened. Complete only once `OWN_TAX_BACKFILL_KINDS` have finished. Every method runs in the caller's
 * unit, read-only is enough, and is scoped to its Market.
 */
export interface MonthEndReader {
  /** Null: more courier invoices than one part of a package holds. */
  books(
    market: MarketContext,
    days: { readonly from: MarketDay; readonly to: MarketDay },
  ): Promise<Pick<
    MonthEndBooks,
    'sales' | 'refunds' | 'commission' | 'fees' | 'invoices' | 'ordersWithUnknownFees'
  > | null>;
  /** The day of the first paid order of the Market; null before it. */
  firstSaleDay(market: MarketContext): Promise<MarketDay | null>;
}

export const MONTH_END_READER = Symbol('reporting.MonthEndReader');
