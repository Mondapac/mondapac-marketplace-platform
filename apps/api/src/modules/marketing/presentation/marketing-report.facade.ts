import type { CallContext } from '@mondapac/shared-kernel';
import type { ViewCampaignForReport } from '../application/use-cases/view-campaign-for-report.use-case';
import type { ViewOrderSourcesForReport } from '../application/use-cases/view-order-sources-for-report.use-case';
import type { MarketingReportFacade, OrderSourcesWindow } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class MarketingReportFacadeImplementation implements MarketingReportFacade {
  constructor(
    private readonly view: ViewCampaignForReport,
    private readonly orderSources: ViewOrderSourcesForReport,
  ) {}

  campaignForReport(context: CallContext, request: { readonly campaignId: string }) {
    return this.view.execute(context, request);
  }

  orderSourcesForReport(context: CallContext, window: OrderSourcesWindow) {
    return this.orderSources.execute(context, window);
  }
}
