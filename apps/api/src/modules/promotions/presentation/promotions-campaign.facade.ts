import type { CallContext } from '@mondapac/shared-kernel';
import type { CampaignPlatformSpendQuery } from '../application/use-cases/campaign-platform-spend.use-case';
import type { DescribeCampaignOffers } from '../application/use-cases/describe-campaign-offers.use-case';
import type { ReadOrderPaymentFees } from '../application/use-cases/read-order-payment-fees.use-case';
import type { StopCampaignOffers } from '../application/use-cases/stop-campaign-offers.use-case';
import type { PromotionsCampaignFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class PromotionsCampaignFacadeImplementation implements PromotionsCampaignFacade {
  constructor(
    private readonly describe: DescribeCampaignOffers,
    private readonly spend: CampaignPlatformSpendQuery,
    private readonly stop: StopCampaignOffers,
    private readonly fees: ReadOrderPaymentFees,
  ) {}

  offersOf(context: CallContext, request: Parameters<PromotionsCampaignFacade['offersOf']>[1]) {
    return this.describe.execute(context, request);
  }

  platformSpendOf(
    context: CallContext,
    request: Parameters<PromotionsCampaignFacade['platformSpendOf']>[1],
  ) {
    return this.spend.execute(context, request);
  }

  stopForBudget(
    context: CallContext,
    request: Parameters<PromotionsCampaignFacade['stopForBudget']>[1],
  ) {
    return this.stop.execute(context, request);
  }

  orderPaymentFees(context: CallContext) {
    return this.fees.execute(context);
  }
}
