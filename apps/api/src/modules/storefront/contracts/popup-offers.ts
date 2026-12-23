import type { CallContext, Money, Temporal } from '@mondapac/shared-kernel';
import type { PopupOfferRef } from '../domain/popups';

/** The facts of an offer a popup may advertise, as its owner states them (never the page). */
export type PopupOfferFacts = PopupRewardFacts | PopupPriceFacts;

/** A platform offer: a discount with every condition a buyer must be told. */
export interface PopupRewardFacts {
  readonly kind?: 'reward';
  readonly reward:
    | { readonly kind: 'percent'; readonly bps: number }
    | { readonly kind: 'fixed'; readonly amount: Money };
  readonly cap: Money | null;
  readonly minSpend: Money | null;
  readonly endsAt: Temporal.Instant | null;
  readonly audience: 'everyone' | 'first-order' | 'returning';
  readonly returningMinDays: number | null;
  readonly oncePerCustomer: boolean;
  readonly limitedAreas: boolean;
  readonly limitedItems: boolean;
  readonly timeZone: string;
  /** A customer can use the offer right now. */
  readonly live: boolean;
}

/** A product on special: its lowest special price now (popup upgrade PR 2.2). */
export interface PopupPriceFacts {
  readonly kind: 'price';
  /** Written with the price, so it never reads as a price of everything on the page. */
  readonly productName: string;
  readonly price: Money;
  /** Only when the Market's was-price rule allows it. */
  readonly was: Money | null;
  /** Several sellers or variants are on special: the text says "From". */
  readonly from: boolean;
  readonly taxInclusive: boolean;
  readonly endsAt: Temporal.Instant | null;
  readonly timeZone: string;
  readonly live: boolean;
}

export type PopupOfferAnswer =
  | { readonly status: 'found'; readonly offer: PopupOfferFacts }
  | { readonly status: 'missing' }
  | { readonly status: 'unavailable' };

/**
 * The offer a popup points at, read through its owner's public facade with the request's context.
 * `missing`: nothing to advertise now; `unavailable`: a failed read (never the same as "no such
 * offer"), so the caller fails closed.
 */
export interface PopupOffers {
  describe(context: CallContext, ref: PopupOfferRef): Promise<PopupOfferAnswer>;
}

/** The part of {@link PopupOffers} promotions answers: a product on special is search's. */
export interface PromotionPopupOffers {
  describe(
    context: CallContext,
    ref: Exclude<PopupOfferRef, { readonly kind: 'product-special' }>,
  ): Promise<PopupOfferAnswer>;
}

/** Nest token of the {@link PopupOffersRegistry}, provided and exported by `StorefrontModule`. */
export const POPUP_OFFERS = Symbol('STOREFRONT_POPUP_OFFERS');

/**
 * The binding of {@link PopupOffers}: storefront owns it and answers `unavailable` until the
 * module that owns offers (promotions) registers itself. Promotions reaches storefront through
 * engagement, so storefront cannot import it; promotions imports storefront and registers. A product
 * on special is read from the shared site offers (`SITE_OFFERS`), which search answers.
 */
export interface PopupOffersRegistry extends PopupOffers {
  register(source: PromotionPopupOffers): void;
  /** True once a source is registered. */
  readonly bound: boolean;
}
