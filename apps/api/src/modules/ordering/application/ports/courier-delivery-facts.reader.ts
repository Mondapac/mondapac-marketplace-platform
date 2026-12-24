import type { Id, MarketContext, Money } from '@mondapac/shared-kernel';
import type { OrderReferenceCode } from '../../domain/order-reference';

/** A seller order as a courier's invoice is checked against it. */
export interface CourierDeliveryRecord {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly code: OrderReferenceCode;
  readonly position: number;
  readonly quote: { readonly fleet: string; readonly price: Money } | null;
}

/** The quotes and references of some seller orders, inside the caller's read-only unit. */
export interface CourierDeliveryFactsReader {
  /** The seller orders of these ids or of the orders with these reference codes; no order, no limit. */
  find(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
    codes: readonly OrderReferenceCode[],
  ): Promise<readonly CourierDeliveryRecord[]>;
}

export const COURIER_DELIVERY_FACTS_READER = Symbol('COURIER_DELIVERY_FACTS_READER');
