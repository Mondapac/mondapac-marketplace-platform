import type { CallContext, Id, Money } from '@mondapac/shared-kernel';

/** One buyable cart line to work the included tax of. */
export interface CartTaxLine {
  readonly offerId: Id<'Offer'>;
  /** The seller of the stored Offer (its registration decides the tax); null when not known. */
  readonly sellerId: Id<'Seller'> | null;
  /** The line amount (unit price times quantity) at the server's current price. */
  readonly amount: Money;
  readonly taxInclusive: boolean | null;
}

/**
 * The tax the cart's prices already include (GST in AU), for display. Null when it cannot be
 * worked out for EVERY line: a price that does not include its tax, mixed currencies, a product
 * with no known tax category, an unknown seller, or a failed read (the seller's registration too). The cart then shows no figure; it never guesses.
 * Never throws. Checkout does not use it: `ordering` asks `tax` itself.
 */
export interface CartTaxSource {
  includedTax(context: CallContext, lines: readonly CartTaxLine[]): Promise<Money | null>;
}

export const CART_TAX_SOURCE = Symbol('CART_TAX_SOURCE');
