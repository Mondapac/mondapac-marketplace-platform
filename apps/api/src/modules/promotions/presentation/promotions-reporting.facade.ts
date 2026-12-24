import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CashbackOfOrdersQuery } from '../application/use-cases/cashback-of-orders.use-case';
import type { ReferralCreditsGivenQuery } from '../application/use-cases/referral-credits-given.use-case';
import type { ReferralCreditsQuery } from '../application/use-cases/referral-credits.use-case';
import type { SumDiscountCost } from '../application/use-cases/sum-discount-cost.use-case';
import type {
  CreditReportWindow,
  DiscountCostRequest,
  PromotionsReportingFacade,
} from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class PromotionsReportingFacadeImplementation implements PromotionsReportingFacade {
  constructor(
    private readonly sumDiscountCost: SumDiscountCost,
    private readonly cashback: CashbackOfOrdersQuery,
    private readonly referrals: ReferralCreditsQuery,
    private readonly referralsGiven: ReferralCreditsGivenQuery,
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
}
