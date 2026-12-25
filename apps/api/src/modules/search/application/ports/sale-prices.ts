import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';

/** One sellable unit with the price `pricing` answers for it. */
export interface SaleUnitRef {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  readonly price: Money;
}

/** What one unit costs any buyer now, below its price, and when that ends (null: no end set). */
export interface UnitSale {
  readonly price: Money;
  readonly endsAt: Temporal.Instant | null;
}

export const saleKeyOf = (unit: Pick<SaleUnitRef, 'offerId' | 'variantId'>): string =>
  `${unit.offerId}/${unit.variantId}`;

/**
 * The sale prices of units, owned by `promotions` (marketing plan PR 2.5): search never works out a
 * discount. Keyed by {@link saleKeyOf}; a unit without a sale is absent. Never fails and never
 * throws: when promotions are off or cannot be read, nothing is on sale and the page shows the price.
 */
export interface SalePrices {
  of(context: CallContext, units: readonly SaleUnitRef[]): Promise<ReadonlyMap<string, UnitSale>>;
}

export const SALE_PRICES = Symbol('SALE_PRICES');
