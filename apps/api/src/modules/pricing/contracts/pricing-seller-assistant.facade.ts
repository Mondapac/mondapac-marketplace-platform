import type { CallContext, Result } from '@mondapac/shared-kernel';

/** One priceable Variant of an own Offer, as the seller's Offer price page reads it. */
export interface SellerAssistantVariantPrice {
  readonly variantId: string;
  /** What a regular-price write needs as `expectedVersion`; null when the Variant has no price yet. */
  readonly seriesVersion: number | null;
  /** The regular price in force, minor units as a string; null when none. */
  readonly regularMinor: string | null;
  /** The series stopped taking prices (read only). */
  readonly retired: boolean;
}

export interface SellerAssistantOfferPrices {
  readonly offerId: string;
  readonly variants: readonly SellerAssistantVariantPrice[];
}

export type SellerAssistantPricesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'pricing.unavailable' };

/**
 * The READ the seller assistant needs from `pricing` (seller assistant phase 1, PR 6): the regular
 * price in force and the series version of the seller's own Offers, through the seller panel's own
 * use case (`pricing.view-offers-prices`, permission `pricing.price.view`) with the caller's
 * `CallContext` unchanged. An Offer that is not the seller's is left out. No Cost, no held price,
 * no special: only what a price suggestion is compared with.
 */
export interface PricingSellerAssistantFacade {
  /** At most 100 Offers a call (the Offer list's page); more is cut into calls of 100. */
  ownRegularPrices(
    context: CallContext,
    offerIds: readonly string[],
  ): Promise<
    Result<
      { readonly currency: string; readonly offers: readonly SellerAssistantOfferPrices[] },
      SellerAssistantPricesFailure
    >
  >;
}

/** Nest token of the {@link PricingSellerAssistantFacade}, provided and exported by `PricingModule`. */
export const PRICING_SELLER_ASSISTANT_FACADE = Symbol('PRICING_SELLER_ASSISTANT_FACADE');
