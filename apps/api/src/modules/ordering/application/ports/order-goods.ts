import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { DeliveryGoods } from '../../../shipping';

/** One line of a basket whose goods are asked about. */
export interface GoodsLine {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly quantity: number;
}

/**
 * What the catalog says about the goods of a basket (weight, size, temperature, dangerous goods),
 * for the courier's price, vehicle and limits. Read with the caller's `CallContext` unchanged.
 */
export interface OrderGoods {
  /** One answer per line, in order; a fact the product does not state is null. Throws on a refusal. */
  goodsOf(context: CallContext, lines: readonly GoodsLine[]): Promise<readonly DeliveryGoods[]>;
}

export const ORDER_GOODS = Symbol('ORDER_GOODS');
