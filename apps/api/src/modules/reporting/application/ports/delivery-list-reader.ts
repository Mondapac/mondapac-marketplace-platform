import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  DeliveryCursor,
  DeliveryListFilter,
  DeliveryRecord,
  DeliverySort,
  DeliveryTabCounts,
} from '../../domain/delivery-list';

/** Every read is of one Market and its currency, as the report's are. */
export interface DeliveryListScope {
  readonly currency: string;
  readonly filter: DeliveryListFilter;
}

/** The rows of the Deliveries list on `reporting.delivery_costs`. Call inside a read-only unit. */
export interface DeliveryListReader {
  /** Rows without the sorted figure come last; ties go by seller order id. */
  page(
    market: MarketContext,
    scope: DeliveryListScope,
    sort: DeliverySort,
    window: { readonly offset: number; readonly limit: number },
  ): Promise<readonly DeliveryRecord[]>;
  /** The newest payments first, after `after`. */
  newest(
    market: MarketContext,
    scope: DeliveryListScope,
    after: DeliveryCursor | null,
    limit: number,
  ): Promise<readonly DeliveryRecord[]>;
  count(market: MarketContext, scope: DeliveryListScope): Promise<number>;
  /** The size of every tab; `overCap` is ordering's answer, null when it had none. */
  tabCounts(
    market: MarketContext,
    currency: string,
    overCap: readonly Id<'SellerOrder'>[] | null,
  ): Promise<DeliveryTabCounts & { readonly loss: number }>;
}

export const DELIVERY_LIST_READER = Symbol('reporting.DeliveryListReader');
