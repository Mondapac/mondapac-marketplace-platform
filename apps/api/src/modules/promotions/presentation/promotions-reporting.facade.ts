import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CashbackOfOrdersQuery } from '../application/use-cases/cashback-of-orders.use-case';
import type { CountBudgetsNearLimit } from '../application/use-cases/count-budgets-near-limit.use-case';
import type { CountReferralsToReview } from '../application/use-cases/count-referrals-to-review.use-case';
import type { CountReviewsToDecide } from '../application/use-cases/count-reviews-to-decide.use-case';
import type { DiscountedOrdersQuery } from '../application/use-cases/discounted-orders.use-case';
import type { DiscountUsesOfOrdersQuery } from '../application/use-cases/discount-uses-of-orders.use-case';
import type { ComingUpQuery } from '../../../platform/work-queue/coming-up';
import type { ListPromotionsAhead } from '../application/use-cases/list-promotions-ahead.use-case';
import type { ListRunningDiscounts } from '../application/use-cases/list-running-discounts.use-case';
import type { ReferralCreditsGivenQuery } from '../application/use-cases/referral-credits-given.use-case';
import type { ReferralCreditsQuery } from '../application/use-cases/referral-credits.use-case';
import type { ListCodePromotions } from '../application/use-cases/list-code-promotions.use-case';
import type { SumDiscountCost } from '../application/use-cases/sum-discount-cost.use-case';
import type { ViewCouponFigures } from '../application/use-cases/view-coupon-figures.use-case';
import type { ViewReferralFigures } from '../application/use-cases/view-referral-figures.use-case';
import type {
  CreditReportWindow,
  DiscountCostRequest,
  PromotionsReportingFacade,
} from '../contracts';

/** The reads of Analytics > Marketing and of the admin work queue (marketing plan PR 0.8). */
export interface MarketingReads {
  readonly discountedOrders: DiscountedOrdersQuery;
  readonly usesOfOrders: DiscountUsesOfOrdersQuery;
  readonly running: ListRunningDiscounts;
  readonly codePromotions: ListCodePromotions;
  readonly coupons: ViewCouponFigures;
  readonly invites: ViewReferralFigures;
  readonly reviews: CountReviewsToDecide;
  readonly budgets: CountBudgetsNearLimit;
  readonly heldReferrals: CountReferralsToReview;
  readonly ahead: ListPromotionsAhead;
}

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class PromotionsReportingFacadeImplementation implements PromotionsReportingFacade {
  constructor(
    private readonly sumDiscountCost: SumDiscountCost,
    private readonly cashback: CashbackOfOrdersQuery,
    private readonly referrals: ReferralCreditsQuery,
    private readonly referralsGiven: ReferralCreditsGivenQuery,
    private readonly marketing: MarketingReads,
  ) {}

  discountCost(context: CallContext, request: DiscountCostRequest) {
    return this.sumDiscountCost.execute(context, request);
  }

  cashbackOfOrders(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return this.cashback.execute(context, request);
  }

  referralCredits(
    context: CallContext,
    request: { readonly creditIds: readonly Id<'PromotionCredit'>[] },
  ) {
    return this.referrals.execute(context, request);
  }

  referralCreditsGiven(
    context: CallContext,
    request: {
      readonly window: CreditReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.referralsGiven.execute(context, request);
  }

  discountedOrders(
    context: CallContext,
    request: {
      readonly window: CreditReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.marketing.discountedOrders.execute(context, request);
  }

  discountUsesOfOrders(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ) {
    return this.marketing.usesOfOrders.execute(context, request);
  }

  runningDiscounts(
    context: CallContext,
    request: { readonly rankedKeys: readonly string[]; readonly limit: number },
  ) {
    return this.marketing.running.execute(context, request);
  }

  codePromotions(context: CallContext, request: { readonly keys: readonly string[] }) {
    return this.marketing.codePromotions.execute(context, request);
  }

  couponFigures(context: CallContext, request: DiscountCostRequest) {
    return this.marketing.coupons.execute(context, request);
  }

  referralFigures(context: CallContext, request: DiscountCostRequest) {
    return this.marketing.invites.execute(context, request);
  }

  reviewsToDecide(context: CallContext, query: WorkQueueCountQuery) {
    return this.marketing.reviews.execute(context, query);
  }

  budgetsNearLimit(context: CallContext, query: WorkQueueCountQuery) {
    return this.marketing.budgets.execute(context, query);
  }

  promotionsAhead(context: CallContext, query: ComingUpQuery) {
    return this.marketing.ahead.execute(context, query);
  }

  referralsToReview(context: CallContext, query: WorkQueueCountQuery) {
    return this.marketing.heldReferrals.execute(context, query);
  }
}
