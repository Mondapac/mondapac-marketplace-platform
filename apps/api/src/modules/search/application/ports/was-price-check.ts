import type { CallContext, Id, Money } from '@mondapac/shared-kernel';

/** The unit, with the seller and product by which promotions finds the sales it was in. */
export interface WasPriceUnit {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
}

/**
 * May this priced unit show `regularPrice` struck through beside its special? The Market's
 * was-price rule, owned by `promotions` (AU: the unit sold at that price on at least 28 of the
 * last 90 days, as `pricing` measures it). Search never applies the rule itself. `false` for
 * "no", and also when the answer cannot be had (promotions off or unavailable, a refusal, a
 * fault): an unproven reference price is never shown (fail closed).
 */
export interface WasPriceCheck {
  eligible(context: CallContext, unit: WasPriceUnit, regularPrice: Money): Promise<boolean>;
}

export const WAS_PRICE_CHECK = Symbol('WAS_PRICE_CHECK');
