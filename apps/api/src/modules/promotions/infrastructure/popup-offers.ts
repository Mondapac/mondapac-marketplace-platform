import type { CallContext } from '@mondapac/shared-kernel';
import type { PopupOfferRef, PromotionPopupOffers } from '../../storefront';
import type { PromotionsFacade } from '../contracts';

/** Storefront's popup offers port, answered from promotions' own public facade (anything else is `unavailable`). */
export class StorefrontPopupOffers implements PromotionPopupOffers {
  constructor(private readonly promotions: PromotionsFacade) {}

  async describe(context: CallContext, ref: Exclude<PopupOfferRef, { kind: 'product-special' }>) {
    try {
      const answer = await this.promotions.describeOffer(
        context,
        ref.kind === 'first-order'
          ? { kind: 'first-order' }
          : { kind: 'promotion', id: ref.id as never },
      );
      if (!answer.ok) {
        // A Market with promotions off has no offer to advertise; anything else is a failed read.
        return answer.error.code === 'promotions.disabled'
          ? ({ status: 'missing' } as const)
          : ({ status: 'unavailable' } as const);
      }
      if (answer.value === null) return { status: 'missing' } as const;
      const { reward, cap, minSpend, endsAt, audience, returningMinDays } = answer.value;
      return {
        status: 'found',
        offer: {
          reward,
          cap,
          minSpend,
          endsAt,
          audience,
          returningMinDays,
          oncePerCustomer: answer.value.oncePerCustomer,
          limitedAreas: answer.value.limitedAreas,
          limitedItems: answer.value.limitedItems,
          timeZone: answer.value.timeZone,
          live: answer.value.live,
        },
      } as const;
    } catch {
      return { status: 'unavailable' } as const;
    }
  }
}
