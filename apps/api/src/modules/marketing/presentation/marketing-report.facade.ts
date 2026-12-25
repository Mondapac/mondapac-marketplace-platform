import type { CallContext } from '@mondapac/shared-kernel';
import type { ViewCampaignForReport } from '../application/use-cases/view-campaign-for-report.use-case';
import type { MarketingReportFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class MarketingReportFacadeImplementation implements MarketingReportFacade {
  constructor(private readonly view: ViewCampaignForReport) {}

  campaignForReport(context: CallContext, request: { readonly campaignId: string }) {
    return this.view.execute(context, request);
  }
}
