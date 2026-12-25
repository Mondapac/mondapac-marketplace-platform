import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ReleasedSales,
  ReleasedSalesQuery,
} from '../../contracts/commission-payouts-released-sales.facade';

/** The released sales of one shop as of `now`, inside the caller's read-only unit. */
export interface ReleasedSalesReader {
  read(
    market: MarketContext,
    query: ReleasedSalesQuery,
    now: Temporal.Instant,
  ): Promise<ReleasedSales>;
}

export const RELEASED_SALES_READER = Symbol('commission-payouts.ReleasedSalesReader');
