import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PromotionsCampaignFacade } from '../../promotions';
import type { CampaignOffers } from '../application/ports/campaign-offers';

/** {@link CampaignOffers} through promotions' facade, with the caller's own context (R3). */
export class PromotionsCampaignOffers implements CampaignOffers {
  constructor(private readonly promotions: PromotionsCampaignFacade) {}

  async describe(context: CallContext, promotionIds: readonly Id<'Promotion'>[]) {
    if (promotionIds.length === 0) return ok(new Map<Id<'Promotion'>, never>());
    const read = await this.promotions.offersOf(context, { promotionIds });
    if (read.ok) return ok(new Map(read.value.map((offer) => [offer.id, offer])));
    switch (read.error.code) {
      case 'access.denied':
        return err('denied' as const);
      case 'promotions.disabled':
        return err('off' as const);
      default:
        return err('unavailable' as const);
    }
  }
}
