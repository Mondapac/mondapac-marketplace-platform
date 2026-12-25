import type { CallContext, Id, Money } from '@mondapac/shared-kernel';

/** One buyable cart line at the server's current price. */
export interface CartDiscountLine {
  readonly lineId: Id<'CartLine'>;
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  readonly unitPrice: Money;
  readonly quantity: number;
}

/**
 * What the cart gets off its goods without a code and without knowing the buyer (marketing plan PR
 * 2.5), so a guest's cart agrees with the sale prices of the cards. `promotions` decides; the cart
 * works nothing out. Null for nothing, when promotions are off and when it cannot be told: the
 * cart then shows its prices. Never throws. A signed-in buyer's own discounts come from
 * `ordering`'s summary, and checkout prices every order itself.
 */
export interface CartDiscountSource {
  automaticDiscount(
    context: CallContext,
    lines: readonly CartDiscountLine[],
  ): Promise<Money | null>;
}

export const CART_DISCOUNT_SOURCE = Symbol('CART_DISCOUNT_SOURCE');
