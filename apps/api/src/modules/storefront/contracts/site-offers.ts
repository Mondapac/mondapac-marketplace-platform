import type { CallContext } from '@mondapac/shared-kernel';
import type { SiteOffer, SiteOfferAnswer } from '../domain/slider-offers';
import type { SlideOfferRef } from '../domain/sliders';

export interface SiteOfferReadOptions {
  /** Answer a test promotion as `held` by `test-mode` instead of `missing` (the popups panel). */
  readonly includeTest?: boolean;
}

/**
 * The offers of a source an admin may pick (popup upgrade PR 2.2). `off`: the Market has promotions
 * switched off; `more`: more match than were read, so the admin searches by name.
 */
export type SiteOfferList =
  | {
      readonly status: 'found';
      readonly offers: readonly { readonly ref: SlideOfferRef; readonly offer: SiteOffer }[];
      readonly more: boolean;
    }
  | { readonly status: 'off' }
  | { readonly status: 'unavailable' };

/**
 * A source of the offers buyer-site slides follow (slider PR 1.5): promotions answers `promotion`
 * and `first-order`, search answers `product-special`. One call reads every ref of a page, keyed by
 * the slider's `slideOfferKey`; a ref the source leaves out of the map is `unavailable`. A source
 * fails closed: a read it cannot make is `unavailable`, never `missing`.
 */
export interface SiteOfferSource {
  describeMany(
    context: CallContext,
    refs: readonly SlideOfferRef[],
    options?: SiteOfferReadOptions,
  ): Promise<ReadonlyMap<string, SiteOfferAnswer>>;
  /** The platform promotions an admin may pick, by part of the name; only their source has it. */
  list?(context: CallContext, ask: { readonly text: string | null }): Promise<SiteOfferList>;
}

/** Nest token of the {@link SiteOffersRegistry}, provided and exported by `StorefrontModule`. */
export const SITE_OFFERS = Symbol('STOREFRONT_SITE_OFFERS');

/**
 * The binding of {@link SiteOfferSource}, one source per kind of offer (Mohammad, PR 1.5 must 3:
 * a second source never replaces the first). A kind with no source is `unavailable`, as is every
 * ref of a source that throws. Storefront imports neither promotions nor search: they import
 * storefront and register.
 */
export interface SiteOffersRegistry extends SiteOfferSource {
  register(kinds: readonly SlideOfferRef['kind'][], source: SiteOfferSource): void;
  /** True once a source of that kind is registered. */
  bound(kind: SlideOfferRef['kind']): boolean;
}
