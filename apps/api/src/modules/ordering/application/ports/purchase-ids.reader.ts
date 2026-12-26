import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  BuyerOrdersRequest,
  MoneyOnItsWayBack,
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
  moneyOnItsWayBack(market: MarketContext, request: BuyerOrdersRequest): Promise<MoneyOnItsWayBack>;
}

export const PURCHASE_IDS_READER = Symbol('PURCHASE_IDS_READER');
