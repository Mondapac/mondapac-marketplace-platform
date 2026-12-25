import type { MarketContext } from '@mondapac/shared-kernel';
import type { ComingUp, ComingUpQuery } from '../../../../platform/work-queue/coming-up';
import type { CampaignEmailChannel } from '../../domain/campaign-email';
import type { CampaignAhead } from '../../contracts/marketing-report.facade';

export const CAMPAIGNS_AHEAD_READER = Symbol('marketing.CampaignsAheadReader');

export interface CampaignsAheadReader {
  /**
   * The planned campaigns that start or end in the window, and the emails and notifications of
   * planned campaigns that are scheduled to go out in it through one of `channels`, earliest first.
   */
  campaignsAhead(
    market: MarketContext,
    query: Pick<ComingUpQuery, 'now' | 'until' | 'limit'>,
    channels: readonly CampaignEmailChannel[],
  ): Promise<ComingUp<CampaignAhead>>;
}
