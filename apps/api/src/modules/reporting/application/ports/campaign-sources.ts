import type { CallContext, Result } from '@mondapac/shared-kernel';
import type {
  CampaignForReport,
  CampaignForReportFailure,
  OrderSourcesForReport,
  OrderSourcesForReportFailure,
} from '../../../marketing';
import type { InstantWindow } from '../../domain/period';

/** What marketing knows of its campaigns, read as the caller: marketing checks its own key. */
export interface CampaignSources {
  campaign(
    context: CallContext,
    campaignId: string,
  ): Promise<Result<CampaignForReport, CampaignForReportFailure>>;
  /** Where the orders placed in the window came from. */
  orderSources(
    context: CallContext,
    window: InstantWindow,
  ): Promise<Result<OrderSourcesForReport, OrderSourcesForReportFailure>>;
}

export const CAMPAIGN_SOURCES = Symbol('reporting.CampaignSources');
