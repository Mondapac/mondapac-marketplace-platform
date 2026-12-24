import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { OrderNetRevenueFacts } from '../../contracts/ordering-reporting.facade';

/**
 * The read behind reporting's net revenue (net revenue, PR 1.1). Runs in a read-only unit, scoped
 * to the Market. It selects its own columns: the buyer and the sealed ship-to address stay unread.
 */
export interface NetRevenueReader {
  /** The paid orders among the ids, by order id; the others are absent. */
  factsOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly OrderNetRevenueFacts[]>;
}

export const NET_REVENUE_READER = Symbol('NET_REVENUE_READER');
