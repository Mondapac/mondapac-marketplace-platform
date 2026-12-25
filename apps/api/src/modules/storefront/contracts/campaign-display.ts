import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { CampaignContentRef } from './storefront-campaign.facade';

/** The time of one campaign: from `start` until just before `end`. */
export interface CampaignTime {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/** Names one piece of content in a {@link CampaignDisplaySource}'s answer. */
export const campaignContentKey = ({ kind, id, slideId }: CampaignContentRef): string =>
  `${kind}:${id}:${slideId ?? ''}`;

/**
 * The campaigns that decide when a popup, slide or showcase is shown (marketing plan PR 4.2, part
 * 2), answered by marketing.
 */
export interface CampaignDisplaySource {
  /**
   * The times of the planned campaigns that hold each piece, by {@link campaignContentKey}, those
   * that are over included. A piece no planned campaign holds is absent, and so is everything while
   * the Market does not show content by campaign dates. Throws when it cannot be read.
   */
  timesOf(
    context: CallContext,
    refs: readonly CampaignContentRef[],
  ): Promise<ReadonlyMap<string, readonly CampaignTime[]>>;
}

/**
 * Where marketing registers its source: storefront imports nothing of marketing, which imports
 * storefront. Without a source no campaign decides anything.
 */
export interface CampaignDisplayRegistry {
  register(source: CampaignDisplaySource): void;
}

/** Nest token of the {@link CampaignDisplayRegistry}, provided and exported by `StorefrontModule`. */
export const CAMPAIGN_DISPLAY = Symbol('STOREFRONT_CAMPAIGN_DISPLAY');
