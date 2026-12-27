import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { DisplayStatus } from '../domain/display-status';
import type { CreatableType, Funding } from '../domain/promotion';

/** The most promotions one read answers; more is refused. */
export const MAX_CAMPAIGN_OFFERS = 200;

/** What a marketing campaign shows of one promotion that belongs to it. Money in minor units. */
export interface CampaignOffer {
  readonly id: Id<'Promotion'>;
  readonly name: string;
  readonly type: CreatableType;
  readonly code: string | null;
  readonly funding: Funding;
  /** False: a seller's own promotion, which cannot belong to a platform campaign. */
  readonly platformOwned: boolean;
  /** Kept by the platform for a purpose of its own: no campaign may count or stop it. */
  readonly platformKept: boolean;
  readonly status: DisplayStatus;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  readonly testMode: boolean;
  readonly currency: string;
  readonly budgetMinor: bigint | null;
  readonly spentMinor: bigint;
  /** The platform's part of what was spent. */
  readonly platformSpentMinor: bigint;
  /** The sellers in a shared (co-funded) promotion now; 0 for the other kinds. */
  readonly joinedSellers: number;
}

export type CampaignOffersFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'promotions.disabled' }
  | { readonly code: 'promotions.unavailable' };

/**
 * What `marketing` reads of promotions for a campaign (marketing plan PR 4.1). The caller's
 * `CallContext` passes through unchanged to the use case.
 */
export interface PromotionsCampaignFacade {
  /**
   * The named promotions (1 to {@link MAX_CAMPAIGN_OFFERS}); one that is unknown, or of another
   * Market, is absent. Key `promotions.promotion.manage`, an admin acting as themselves. One
   * read-only unit, so never call it inside one.
   */
  offersOf(
    context: CallContext,
    request: { readonly promotionIds: readonly Id<'Promotion'>[] },
  ): Promise<Result<readonly CampaignOffer[], CampaignOffersFailure>>;
  /**
   * What the platform paid through each named promotion so far, minor units, for the budget check
   * of a campaign; one that is unknown is absent. The Market's system actor only. One read-only
   * unit.
   */
  platformSpendOf(
    context: CallContext,
    request: { readonly promotionIds: readonly Id<'Promotion'>[] },
  ): Promise<Result<ReadonlyMap<Id<'Promotion'>, bigint>, CampaignOffersFailure>>;
  /**
   * Pauses the named promotions that are live and the platform's own, because the budget of their
   * campaign is used up; an admin starts them again. The Market's system actor only. A unit per
   * promotion; one that is locked by another change is left for the next call.
   */
  stopForBudget(
    context: CallContext,
    request: {
      readonly campaignId: Id<'Campaign'>;
      readonly promotionIds: readonly Id<'Promotion'>[];
    },
  ): Promise<Result<{ readonly stopped: number }, CampaignOffersFailure>>;
  /**
   * What the card payment of an order costs, as the cost checks of the referrals count it: an admin sets
   * both numbers under Settings > Promotion rules. Null: the Market sets none. For
   * any platform admin, without a key of promotions. One read-only unit, so never call it inside one.
   */
  orderPaymentFees(
    context: CallContext,
  ): Promise<Result<OrderPaymentFees | null, CampaignOffersFailure>>;
}

/** A share of the order, in basis points, and a fixed part, in minor units of the Market currency. */
export interface OrderPaymentFees {
  readonly paymentFeeBps: number;
  readonly paymentFeeFixedMinor: bigint;
}

/** Nest token of the {@link PromotionsCampaignFacade}, exported by `PromotionsModule`. */
export const PROMOTIONS_CAMPAIGN_FACADE = Symbol('PROMOTIONS_CAMPAIGN_FACADE');
