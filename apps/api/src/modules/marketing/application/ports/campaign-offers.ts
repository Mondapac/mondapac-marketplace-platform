import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { OfferFacts } from '../../domain/readiness';

/** A promotion as a campaign shows it. Money in minor units. */
export interface CampaignOfferView extends OfferFacts {
  readonly id: Id<'Promotion'>;
  readonly name: string;
  readonly type: string;
  readonly code: string | null;
  readonly platformOwned: boolean;
  readonly platformKept: boolean;
  readonly startsAt: Temporal.Instant;
  readonly currency: string;
  readonly budgetMinor: bigint | null;
  readonly spentMinor: bigint;
  readonly platformSpentMinor: bigint;
}

/** Why the promotions cannot be shown: no key for them, promotions are off, or an outage. */
export type OffersUnread = 'denied' | 'off' | 'unavailable';

/** Reads promotions as the caller (R3). Called outside every unit of marketing. */
export interface CampaignOffers {
  /** The promotions named; an unknown one is absent. No ids answers none. */
  describe(
    context: CallContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<Result<ReadonlyMap<Id<'Promotion'>, CampaignOfferView>, OffersUnread>>;
}

export const CAMPAIGN_OFFERS = Symbol('MARKETING_CAMPAIGN_OFFERS');
