import type { CallContext } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { ComingUpQuery } from '../../../platform/work-queue/coming-up';
import type { ListCampaignsAhead } from '../application/use-cases/list-campaigns-ahead.use-case';
import type { CountShopReferralsToReview } from '../application/use-cases/count-referrals-to-review.use-case';
import type { ViewCampaignForReport } from '../application/use-cases/view-campaign-for-report.use-case';
import type { ViewOrderSourcesForReport } from '../application/use-cases/view-order-sources-for-report.use-case';
import type { ViewShopReferralFigures } from '../application/use-cases/view-shop-referral-figures.use-case';
import type { MarketingReportFacade, OrderSourcesWindow } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class MarketingReportFacadeImplementation implements MarketingReportFacade {
  constructor(
    private readonly view: ViewCampaignForReport,
    private readonly orderSources: ViewOrderSourcesForReport,
    private readonly heldReferrals: CountShopReferralsToReview,
    private readonly shopReferrals: ViewShopReferralFigures,
    private readonly ahead: ListCampaignsAhead,
  ) {}

  campaignsAhead(context: CallContext, query: ComingUpQuery) {
    return this.ahead.execute(context, query);
  }

  campaignForReport(context: CallContext, request: { readonly campaignId: string }) {
    return this.view.execute(context, request);
  }

  orderSourcesForReport(context: CallContext, window: OrderSourcesWindow) {
    return this.orderSources.execute(context, window);
  }

  shopReferralFigures(context: CallContext, window: OrderSourcesWindow) {
    return this.shopReferrals.execute(context, window);
  }

  referralsToReview(context: CallContext, query: WorkQueueCountQuery) {
    return this.heldReferrals.execute(context, query);
  }
}
