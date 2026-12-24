import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { DescribeCampaignOffers } from '../application/use-cases/describe-campaign-offers.use-case';
import type { PromotionsCampaignFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class PromotionsCampaignFacadeImplementation implements PromotionsCampaignFacade {
  constructor(private readonly describe: DescribeCampaignOffers) {}

  offersOf(context: CallContext, request: { readonly promotionIds: readonly Id<'Promotion'>[] }) {
    return this.describe.execute(context, request);
  }
}
