import type { CallContext } from '@mondapac/shared-kernel';
import type { MarketingReportFacade } from '../../marketing';
import type { CampaignSources } from '../application/ports/campaign-sources';
import type { InstantWindow } from '../domain/period';

/** {@link CampaignSources} on marketing's report facade. */
export class FacadeCampaignSources implements CampaignSources {
  constructor(private readonly marketing: MarketingReportFacade) {}

  campaign(context: CallContext, campaignId: string) {
    return this.marketing.campaignForReport(context, { campaignId });
  }

  orderSources(context: CallContext, window: InstantWindow) {
    return this.marketing.orderSourcesForReport(context, window);
  }

  shopReferrals(context: CallContext, window: InstantWindow) {
    return this.marketing.shopReferralFigures(context, window);
  }
}
