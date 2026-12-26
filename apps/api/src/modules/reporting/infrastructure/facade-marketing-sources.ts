import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { OrderingReportingFacade } from '../../ordering';
import { MAX_RANKED_DISCOUNTS, type PromotionsReportingFacade } from '../../promotions';
import type {
  MarketingSourceFailure,
  MarketingSources,
} from '../application/ports/marketing-sources';
import type { InstantWindow } from '../domain/period';

/** Lets an owner's refusal of the key through (the dashboard leaves the section out). */
function answerOf<T>(
  answer: Result<T, { readonly code: string }>,
): Result<T, MarketingSourceFailure> {
  if (answer.ok) return answer;
  const { code } = answer.error;
  return code.startsWith('access.') && code !== 'access.unavailable'
    ? err(answer.error as AccessDenied)
    : err({ code: 'access.unavailable' });
}

/** {@link MarketingSources} on the reporting facades of promotions and ordering. */
export class FacadeMarketingSources implements MarketingSources {
  constructor(
    private readonly promotions: Pick<
      PromotionsReportingFacade,
      'runningDiscounts' | 'couponFigures' | 'referralFigures'
    >,
    private readonly ordering: Pick<OrderingReportingFacade, 'repeatBuyers'>,
  ) {}

  async running(context: CallContext, rankedKeys: readonly string[], limit: number) {
    return answerOf(
      await this.promotions.runningDiscounts(context, {
        rankedKeys: rankedKeys.slice(0, MAX_RANKED_DISCOUNTS),
        limit,
      }),
    );
  }

  async couponFigures(context: CallContext, currency: string, window: InstantWindow) {
    return answerOf(await this.promotions.couponFigures(context, { window, currency }));
  }

  async referralFigures(context: CallContext, currency: string, window: InstantWindow) {
    return answerOf(await this.promotions.referralFigures(context, { window, currency }));
  }

  async repeatBuyers(context: CallContext, window: InstantWindow, withinDays: number) {
    return answerOf(await this.ordering.repeatBuyers(context, { window, withinDays }));
  }
}
