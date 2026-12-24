import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PromotionsCampaignFacade } from '../../promotions';
import type { OfferSpend } from '../application/ports/offer-spend';

const unread = (code: string) =>
  err(code === 'promotions.disabled' ? ('off' as const) : ('unavailable' as const));

/** {@link OfferSpend} through promotions' facade, as the system actor of the job. */
export class PromotionsOfferSpend implements OfferSpend {
  constructor(private readonly promotions: PromotionsCampaignFacade) {}

  async platformSpentOf(context: CallContext, promotionIds: readonly Id<'Promotion'>[]) {
    if (promotionIds.length === 0) return ok(new Map<Id<'Promotion'>, bigint>());
    const read = await this.promotions.platformSpendOf(context, { promotionIds });
    return read.ok ? read : unread(read.error.code);
  }

  async stop(
    context: CallContext,
    campaignId: Id<'Campaign'>,
    promotionIds: readonly Id<'Promotion'>[],
  ) {
    if (promotionIds.length === 0) return ok(0);
    const stop = await this.promotions.stopForBudget(context, { campaignId, promotionIds });
    return stop.ok ? ok(stop.value.stopped) : unread(stop.error.code);
  }
}
