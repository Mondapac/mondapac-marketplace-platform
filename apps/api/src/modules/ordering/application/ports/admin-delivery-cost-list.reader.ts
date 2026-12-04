import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  DeliveryCostCursor,
  DeliveryCostFilter,
  DeliveryCostRecord,
  DeliveryCostSort,
  DeliveryCostTabCounts,
} from '../../domain/admin-delivery-cost-list';

export const ADMIN_DELIVERY_COST_LIST_READER = Symbol('ADMIN_DELIVERY_COST_LIST_READER');

/**
 * The read side of the admin Delivery costs list: the paid seller orders of the Market that carry a
 * courier delivery quote. Every method runs in the open read unit of the use case, through the
 * Market-scoped client, and only ever sees the Market's own rows.
 */
export interface AdminDeliveryCostListReader {
  /**
   * One page of the seller orders matching the filter, in the sort's order (ties by id). With
   * `after` (Previous/Next paging, newest payment first only) the page starts after that row.
   */
  page(
    market: MarketContext,
    filter: DeliveryCostFilter,
    sort: DeliveryCostSort,
    offset: number,
    limit: number,
    after?: DeliveryCostCursor | null,
  ): Promise<readonly DeliveryCostRecord[]>;
  count(market: MarketContext, filter: DeliveryCostFilter): Promise<number>;
  /** The Market's delivery costs per tab, whatever the filter. */
  countByTab(market: MarketContext): Promise<DeliveryCostTabCounts>;
}
