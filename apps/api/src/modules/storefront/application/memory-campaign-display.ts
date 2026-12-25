import type { CallContext } from '@mondapac/shared-kernel';
import type { CampaignContentRef } from '../contracts/storefront-campaign.facade';
import {
  campaignContentKey,
  type CampaignDisplay,
  type CampaignTime,
} from './ports/campaign-display';

/** {@link CampaignDisplay} in memory, for the module's tests. */
export class MemoryCampaignDisplay implements CampaignDisplay {
  readonly times = new Map<string, readonly CampaignTime[]>();
  readonly asked: (readonly string[])[] = [];
  /** The campaigns cannot be read. */
  down = false;

  hold(ref: CampaignContentRef, ...times: readonly CampaignTime[]): void {
    this.times.set(campaignContentKey(ref), times);
  }
  timesOf(_context: CallContext, refs: readonly CampaignContentRef[]) {
    this.asked.push(refs.map(campaignContentKey));
    return Promise.resolve(this.down ? null : this.times);
  }
}
