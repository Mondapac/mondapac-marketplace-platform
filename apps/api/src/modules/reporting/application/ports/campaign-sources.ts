import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CampaignForReport, CampaignForReportFailure } from '../../../marketing';

/** What marketing knows of a campaign, read as the caller: marketing checks its own key. */
export interface CampaignSources {
  campaign(
    context: CallContext,
    campaignId: string,
  ): Promise<Result<CampaignForReport, CampaignForReportFailure>>;
}

export const CAMPAIGN_SOURCES = Symbol('reporting.CampaignSources');
