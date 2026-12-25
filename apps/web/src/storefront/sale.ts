import type { Money, PackDate } from './types.ts';

// The sale of a unit or a card as the API sends it (`sale`, marketing plan PR 2.5): promotions
// decides what is on sale and whether the earlier price may be struck through. Nothing is worked
// out here; an answer that is not a lower price in the same currency is no sale. Pure.

/** The prices of a card or an offer; `price` absent when it shows none. */
export interface Priced {
  readonly price?: Money;
  readonly priceFrom?: boolean;
  readonly wasPrice?: Money;
  readonly onSpecial?: boolean;
  readonly cartPrice?: Money;
  readonly packDate?: PackDate;
}

/** A sale already read from the answer. */
export interface Sale {
  readonly price: Money;
  /** The earlier price the was-price rule allows, or undefined. */
  readonly was: Money | undefined;
  /** True when the units differ in what they cost now: "From". */
  readonly varies: boolean;
  /** The date on the pack of the units at this price; undefined for ordinary stock. */
  readonly packDate: PackDate | undefined;
}

/** The entry with the sale price in place of its price; the entry itself without a usable sale. */
export function onSale<T extends Priced>(entry: T, sale: Sale | undefined): T {
  const { price } = entry;
  if (
    price === undefined ||
    sale === undefined ||
    sale.price.currency !== price.currency ||
    sale.price.amount >= price.amount
  )
    return entry;
  const was =
    sale.was !== undefined &&
    sale.was.currency === sale.price.currency &&
    sale.was.amount > sale.price.amount
      ? sale.was
      : undefined;
  // The "From" and the earlier price of the entry belong to the price that is replaced.
  const shown: { priceFrom?: boolean; wasPrice?: Money } & T = { ...entry };
  delete shown.priceFrom;
  delete shown.wasPrice;
  return {
    ...shown,
    price: sale.price,
    ...(sale.varies ? { priceFrom: true } : {}),
    ...(was === undefined ? {} : { wasPrice: was }),
    onSpecial: true,
    cartPrice: price,
    ...(sale.packDate === undefined ? {} : { packDate: sale.packDate }),
  };
}
