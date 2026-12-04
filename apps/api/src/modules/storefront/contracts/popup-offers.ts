import type { CallContext, Money, Temporal } from '@mondapac/shared-kernel';
import type { PopupOfferRef } from '../domain/popups';

/** The facts of an offer a popup may advertise, as promotions states them (never the page). */
export interface PopupOfferFacts {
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

/**
 * The offer a popup points at, read through promotions' public facade with the request's context.
 * `unavailable` is a failed read (never the same as "no such offer"): the caller fails closed.
 */
export interface PopupOffers {
  describe(
    context: CallContext,
    ref: PopupOfferRef,
  ): Promise<
    | { readonly status: 'found'; readonly offer: PopupOfferFacts }
    | { readonly status: 'missing' }
    | { readonly status: 'unavailable' }
  >;
}

/** Nest token of the {@link PopupOffersRegistry}, provided and exported by `StorefrontModule`. */
export const POPUP_OFFERS = Symbol('STOREFRONT_POPUP_OFFERS');

/**
 * The binding of {@link PopupOffers}: storefront owns it and answers `unavailable` until the
 * module that owns offers (promotions) registers itself. Promotions reaches storefront through
 * engagement, so storefront cannot import it; promotions imports storefront and registers.
 */
export interface PopupOffersRegistry extends PopupOffers {
  register(source: PopupOffers): void;
  /** True once a source is registered. */
  readonly bound: boolean;
}
