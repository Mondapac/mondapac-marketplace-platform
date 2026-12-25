import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ApologyCouponUse,
  CouponFigures,
  DiscountCostRequest,
  PromotionCodeKind,
} from '../../contracts/promotions-reporting.facade';

/** Promotions by what their end says of the coupons under them; a coupon may end before them. */
export interface EndedWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** The promotions that end in `[from, to)`. */
  readonly endsWithin: readonly Id<'Promotion'>[];
  /** Those that do not end before `from`, `endsWithin` included. */
  readonly endsLater: readonly Id<'Promotion'>[];
}

export interface EndsBy {
  readonly at: Temporal.Instant;
  /** Those of the asked promotions that end by then: every coupon under them does. */
  readonly promotionIds: readonly Id<'Promotion'>[];
}

/** The reads of the Coupons card (marketing plan PR 1.6): counts in the database, never the rows. */
export interface CouponFiguresReader {
  /** How each of these promotions is used; one that needs no code is not in the answer. */
  codeKinds(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<string, PromotionCodeKind>>;
  /** Generated codes and personal coupons that ended in the window without one use. */
  countEndedUnused(market: MarketContext, ended: EndedWindow): Promise<number>;
  /** Those of these promotions that can be used now, and of them the ones that end by a time. */
  countReady(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
    endsBy: EndsBy,
    now: Temporal.Instant,
  ): Promise<NonNullable<CouponFigures['now']>>;
  /** What the apology coupons took from the orders paid in the window. */
  apologyUses(
    market: MarketContext,
    request: DiscountCostRequest,
  ): Promise<readonly ApologyCouponUse[]>;
}

export const COUPON_FIGURES_READER = Symbol('PROMOTIONS_COUPON_FIGURES_READER');
