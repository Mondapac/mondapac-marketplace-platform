import { Temporal, type CallContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SettingsFacade } from '../../settings';
import type { ReviewAnswerPolicy } from '../application/ports/review-answer-policy';
import type { ReviewAnswerRule } from '../domain/review-due-time';

/** {@link ReviewAnswerPolicy}: the days from the admin's settings, the calendar from Market config. */
export class SettingsReviewAnswerPolicy implements ReviewAnswerPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly settings: Pick<SettingsFacade, 'sellerAnswerDays'>,
  ) {}

  async ruleOf(context: CallContext): Promise<ReviewAnswerRule | null> {
    const { timezone, sellers } = this.markets.get(context.market.marketId);
    const days = await this.settings.sellerAnswerDays(context);
    if (sellers === undefined || days === null) return null;
    return {
      days,
      weekdays: sellers.reviewAnswer.weekdays,
      cutOff: Temporal.PlainTime.from(sellers.reviewAnswer.cutOff),
      holidays: sellers.specialDayCalendar.holidays
        .filter(({ zones }) => zones.includes(timezone))
        .map(({ date }) => Temporal.PlainDate.from(date)),
      timezone,
    };
  }
}
