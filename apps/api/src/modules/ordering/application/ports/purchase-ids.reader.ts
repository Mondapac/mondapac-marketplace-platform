import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  BuyerOrdersRequest,
  MoneyOnItsWayBack,
  PurchaseHistory,
  PurchaseIds,
  PurchaseIdsRequest,
} from '../../contracts/ordering-purchases.facade';

/** Pages of recent paid orders and refunds, ids only. Runs in a read-only unit. */
export interface PurchaseIdsReader {
  paidOrders(market: MarketContext, request: PurchaseIdsRequest): Promise<PurchaseIds<'Order'>>;
  refundedSellerOrders(
    market: MarketContext,
    request: PurchaseIdsRequest,
  ): Promise<PurchaseIds<'SellerOrder'>>;
  /** Null when the order is not known; `unpaid` before it is paid. */
  purchaseHistory(
    market: MarketContext,
    orderId: Id<'Order'>,
  ): Promise<PurchaseHistory | 'unpaid' | null>;
  moneyOnItsWayBack(market: MarketContext, request: BuyerOrdersRequest): Promise<MoneyOnItsWayBack>;
}

export const PURCHASE_IDS_READER = Symbol('PURCHASE_IDS_READER');
