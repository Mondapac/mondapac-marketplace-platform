import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { DeliveryGoods } from '../../shipping';
import type { GoodsLine, OrderGoods } from './ports/order-goods';

const logger = new Logger('OrderingDeliveryGoods');

/** The goods of each seller's part of the basket; null when the catalog cannot be read. */
export async function goodsOfSellers(
  deps: { readonly goods: OrderGoods },
  context: CallContext,
  sellers: readonly { readonly sellerId: Id<'Seller'>; readonly lines: readonly GoodsLine[] }[],
): Promise<ReadonlyMap<Id<'Seller'>, readonly DeliveryGoods[]> | null> {
  try {
    const all = await deps.goods.goodsOf(
      context,
      sellers.flatMap((seller) => seller.lines),
    );
    const result = new Map<Id<'Seller'>, readonly DeliveryGoods[]>();
    let from = 0;
    for (const { sellerId, lines } of sellers) {
      result.set(sellerId, all.slice(from, from + lines.length));
      from += lines.length;
    }
    return result;
  } catch {
    logger.warn({
      msg: 'ordering.delivery-goods-unreadable',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}
