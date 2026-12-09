import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  MAX_LIST_OFFERS,
  type ViewOffersPrices,
} from '../application/use-cases/view-offers-prices.use-case';
import type {
  PricingSellerAssistantFacade,
  SellerAssistantOfferPrices,
} from '../contracts/pricing-seller-assistant.facade';

/** Passes the caller's `CallContext` unchanged to the seller's own use case, so the gate runs. */
export class PricingSellerAssistantFacadeImplementation implements PricingSellerAssistantFacade {
  constructor(private readonly view: ViewOffersPrices) {}

  async ownRegularPrices(
    context: CallContext,
    offerIds: readonly string[],
  ): ReturnType<PricingSellerAssistantFacade['ownRegularPrices']> {
    const unique = [...new Set(offerIds)];
    const offers: SellerAssistantOfferPrices[] = [];
    let currency = '';
    for (let start = 0; start < unique.length; start += MAX_LIST_OFFERS) {
      const read = await this.view.execute(context, {
        offerIds: unique.slice(start, start + MAX_LIST_OFFERS).join(','),
      });
      if (!read.ok) {
        return err(
          read.error.code === 'access.denied'
            ? { code: 'access.denied' }
            : { code: 'pricing.unavailable' },
        );
      }
      currency = read.value.currency;
      for (const offer of read.value.offers) {
        offers.push({
          offerId: offer.offerId,
          variants: offer.variants.map((variant) => ({
            variantId: variant.variantId,
            seriesVersion: variant.seriesVersion,
            regularMinor: variant.inForce?.amount ?? null,
            retired: variant.retired,
          })),
        });
      }
    }
    return ok({ currency, offers });
  }
}
