import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/** `off`: promotions are switched off in the Market, so nothing is spent. */
export type OfferSpendUnread = 'off' | 'unavailable';

/** Promotions as the budget check meets them: as the system, outside every unit of marketing. */
export interface OfferSpend {
  /** What the platform paid through each promotion so far, minor units; an unknown one is absent. */
  platformSpentOf(
    context: CallContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<Result<ReadonlyMap<Id<'Promotion'>, bigint>, OfferSpendUnread>>;
  /** Pauses those that are live, because the campaign's budget is used up; answers how many. */
  stop(
    context: CallContext,
    campaignId: Id<'Campaign'>,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<Result<number, OfferSpendUnread>>;
}

export const OFFER_SPEND = Symbol('MARKETING_OFFER_SPEND');
