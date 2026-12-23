import type { CallContext, Clock } from '@mondapac/shared-kernel';
import type {
  PopupOfferAnswer,
  PopupOffersRegistry,
  PromotionPopupOffers,
} from '../application/ports/popup-offers';
import type { SiteOfferSource } from '../application/ports/site-offers';
import { popupFactsOf } from '../application/popup-offer-facts';
import type { PopupOfferRef } from '../domain/popups';
import { slideOfferKey } from '../domain/sliders';

/**
 * {@link PopupOffersRegistry}: promotions' offers from its registered source (none: `unavailable`,
 * the popup hides); a product on special from the shared site offers.
 */
export class OffersRegistry implements PopupOffersRegistry {
  #source: PromotionPopupOffers | null = null;

  constructor(
    private readonly siteOffers: Pick<SiteOfferSource, 'describeMany'>,
    private readonly clock: Clock,
  ) {}

  get bound(): boolean {
    return this.#source !== null;
  }

  register(source: PromotionPopupOffers): void {
    this.#source = source;
  }

  async describe(context: CallContext, ref: PopupOfferRef): Promise<PopupOfferAnswer> {
    if (ref.kind !== 'product-special') {
      return this.#source === null
        ? { status: 'unavailable' }
        : this.#source.describe(context, ref);
    }
    const answer = (await this.siteOffers.describeMany(context, [ref])).get(slideOfferKey(ref));
    if (answer === undefined || answer.status !== 'found') {
      return { status: answer?.status ?? 'unavailable' };
    }
    const offer = popupFactsOf(answer.offer, this.clock.now());
    // No special now: nothing to advertise until the next one.
    return offer === null ? { status: 'missing' } : { status: 'found', offer };
  }
}
