import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';

/** One sell unit's price now, when it is a special (slider PR 1.5). */
export interface UnitSpecial {
  readonly price: Money;
  readonly taxInclusive: boolean;
  readonly endsAt: Temporal.Instant;
  /** The regular price in force beside it: a reference only, shown by the was-price rule. */
  readonly regularPrice: Money | null;
}

/** What one sell unit costs now by pricing. */
export interface PricedNow {
  readonly price: Money;
  readonly taxInclusive: boolean;
}

/**
 * Pricing's effective prices of many (Offer, Variant) keys, read in parts of at most 200 (pricing's
 * batch limit). The answer holds the keys whose price now is a special, keyed `offerId/variantId`;
 * `priced` holds the price now of every key that has one. Any part that fails makes the whole answer null: the
 * caller fails closed (Mohammad, PR 1.5 must 7).
 */
export interface SpecialPrices {
  specials(
    context: CallContext,
    keys: readonly { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> }[],
  ): Promise<{
    readonly specials: ReadonlyMap<string, UnitSpecial>;
    readonly priced: ReadonlyMap<string, PricedNow>;
  } | null>;
}

export const SPECIAL_PRICES = Symbol('SEARCH_SPECIAL_PRICES');
