import type { CallContext } from '@mondapac/shared-kernel';
import type { CampaignTime } from '../../contracts/campaign-display';
import type { CampaignContentRef } from '../../contracts/storefront-campaign.facade';

// The registry lives in the module's contracts, since marketing implements its source.
export {
  CAMPAIGN_DISPLAY,
  campaignContentKey,
  type CampaignDisplayRegistry,
  type CampaignDisplaySource,
  type CampaignTime,
} from '../../contracts/campaign-display';

export interface CampaignDisplay {
  /**
   * The times of the campaigns that hold each piece; see `CampaignDisplaySource`. Null: they could
   * not be read. Ask outside any unit.
   */
  timesOf(
    context: CallContext,
    refs: readonly CampaignContentRef[],
  ): Promise<ReadonlyMap<string, readonly CampaignTime[]> | null>;
}
