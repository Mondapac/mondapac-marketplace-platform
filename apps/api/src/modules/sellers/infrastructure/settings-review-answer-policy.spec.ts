import { Temporal, type CallContext, type MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SettingsReviewAnswerPolicy } from './settings-review-answer-policy';

const context = { market: { marketId: 'M1' as MarketId } } as CallContext;
const market = {
  timezone: 'Australia/Brisbane',
  sellers: {
    reviewAnswer: { days: 9, weekdays: [1, 2], cutOff: '15:30' },
    specialDayCalendar: {
      holidays: [
        { date: '2026-12-25', name: 'Here', zones: ['Australia/Sydney', 'Australia/Brisbane'] },
        { date: '2026-11-03', name: 'Elsewhere', zones: ['Australia/Melbourne'] },
      ],
    },
  },
};
const policy = (config: unknown, days: number | null) =>
  new SettingsReviewAnswerPolicy({ get: () => config } as unknown as MarketRegistry, {
    sellerAnswerDays: () => Promise.resolve(days),
  });

describe('SettingsReviewAnswerPolicy', () => {
  it("takes the days from the settings and the holidays of the Market's own zone only", async () => {
    expect(await policy(market, 3).ruleOf(context)).toEqual({
      days: 3,
      weekdays: [1, 2],
      cutOff: Temporal.PlainTime.from('15:30'),
      holidays: [Temporal.PlainDate.from('2026-12-25')],
      timezone: 'Australia/Brisbane',
    });
  });

  it('answers null without a readable setting, and in a Market without sellers', async () => {
    expect(await policy(market, null).ruleOf(context)).toBeNull();
    expect(await policy({ ...market, sellers: undefined }, 3).ruleOf(context)).toBeNull();
  });
});
