import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';

/** One sellable unit with the price `pricing` answers for it. */
export interface SaleUnitRef {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  readonly price: Money;
}

/** The use-by or best-before date of the units a near-expiry sale sells: a calendar day. */
export interface PackDate {
  readonly kind: 'USE_BY' | 'BEST_BEFORE';
  readonly date: string;
}

/** What one unit costs any buyer now, below its price, and when that ends (null: no end set). */
export interface UnitSale {
  readonly price: Money;
  readonly endsAt: Temporal.Instant | null;
  /** Shown wherever this price is; null for a sale of ordinary stock. */
  readonly packDate: PackDate | null;
}

/** The sellers (null: any) and the goods, by one of the three lists (all empty: any product). */
export interface SaleScopeRef {
  readonly sellerIds: readonly Id<'Seller'>[] | null;
  readonly productIds: readonly Id<'Product'>[];
  /** Each stands for every category below it too. */
  readonly categoryIds: readonly Id<'Category'>[];
  readonly brandIds: readonly Id<'Brand'>[];
  /** False when its goods could not be read: it lists none, which is not "any product". */
  readonly goodsKnown: boolean;
}

export interface ToldSales {
  readonly sales: ReadonlyMap<string, UnitSale>;
  readonly known: boolean;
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
  /**
   * As `of`, for a list of the sales themselves: `known` is false when promotions could not answer
   * for every unit, so "no sale" is not mistaken for "not told". Promotions off is known.
   */
  told(context: CallContext, units: readonly SaleUnitRef[]): Promise<ToldSales>;
  /**
   * Where such a sale may apply now, to find a list's candidates; `of` decides for each unit. None
   * while promotions are off. `null`: promotions could not answer.
   */
  scopes(context: CallContext): Promise<readonly SaleScopeRef[] | null>;
}

export const SALE_PRICES = Symbol('SALE_PRICES');
