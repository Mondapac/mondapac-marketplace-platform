import { Logger } from '@nestjs/common';
import type { CallContext, Clock } from '@mondapac/shared-kernel';
import { BriefMemory } from '../application/brief-memory';
import {
  campaignContentKey,
  type CampaignDisplay,
  type CampaignDisplayRegistry,
  type CampaignDisplaySource,
  type CampaignTime,
} from '../application/ports/campaign-display';
import type { CampaignContentRef } from '../contracts/storefront-campaign.facade';

/** How long a campaign's times are reused; a start or an end itself acts at once. */
const TIMES_MS = 10_000;
/** The popups and the sliders of a few hundred pages. */
const KEPT = 500;

type Times = ReadonlyMap<string, readonly CampaignTime[]>;
const NONE: Times = new Map();

/** {@link CampaignDisplay} over the one source marketing registers. */
export class CampaignDisplaySources implements CampaignDisplay, CampaignDisplayRegistry {
  readonly #logger = new Logger('StorefrontCampaignDisplay');
  readonly #memory: BriefMemory<Times | null>;
  #source: CampaignDisplaySource | null = null;

  constructor(clock: Clock) {
    this.#memory = new BriefMemory(clock, TIMES_MS, KEPT);
  }

  register(source: CampaignDisplaySource): void {
    this.#source = source;
  }

  async timesOf(context: CallContext, refs: readonly CampaignContentRef[]): Promise<Times | null> {
    const source = this.#source;
    if (source === null || refs.length === 0) return NONE;
    const { marketId, tenantId } = context.market;
    const key = [marketId, tenantId, ...refs.map(campaignContentKey).sort()].join('|');
    return this.#memory.read(key, async () => {
      try {
        return { value: await source.timesOf(context, refs), keep: true };
      } catch (error) {
        this.#logger.error({
          msg: 'storefront.campaign-display.unavailable',
          error: error instanceof Error ? error.name : 'unknown',
          marketId,
          correlationId: context.correlationId,
        });
        return { value: null, keep: false };
      }
    });
  }
}
