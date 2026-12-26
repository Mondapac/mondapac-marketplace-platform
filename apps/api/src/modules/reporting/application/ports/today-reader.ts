import type { MarketContext } from '@mondapac/shared-kernel';
import type { DaySoFar, OrdersSoFar, SalesSoFar } from '../../domain/today-so-far';

/**
 * The paid seller orders of one Market day up to an instant (`seller_orders` by `paid_day`), in
 * `currency` only (the Market's), for the dashboard's "Today so far". The rollups are per whole day,
 * so these read the facts. Read-only and scoped to the Market.
 */
export interface TodayReader {
  salesOf(market: MarketContext, currency: string, part: DaySoFar): Promise<SalesSoFar>;
  ordersOf(market: MarketContext, currency: string, part: DaySoFar): Promise<OrdersSoFar>;
}

export const TODAY_READER = Symbol('reporting.TodayReader');
