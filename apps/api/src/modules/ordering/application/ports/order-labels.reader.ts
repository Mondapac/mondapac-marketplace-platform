import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { OrderLabelsAnswer } from '../../contracts/ordering-order-labels.facade';
import type { ParsedOrderReference } from '../../domain/order-reference';

/**
 * The references of orders and seller orders, inside the caller's read-only unit. With a
 * `sellerId`, only that seller's parts exist: any other answers like an unknown one.
 */
export interface OrderLabelsReader {
  labelsOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
    sellerOrderIds: readonly Id<'SellerOrder'>[],
    sellerId?: Id<'Seller'>,
  ): Promise<OrderLabelsAnswer>;

  /** The Market's order with this reference (and this seller part, when one was typed), or null. */
  orderOf(
    market: MarketContext,
    reference: ParsedOrderReference,
    sellerId?: Id<'Seller'>,
  ): Promise<Id<'Order'> | null>;
}

export const ORDER_LABELS_READER = Symbol('ORDER_LABELS_READER');
