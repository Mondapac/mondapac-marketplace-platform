import type { ReviewAnswerPolicy } from '../../src/modules/sellers/application/ports/review-answer-policy';
import { SettingsReviewAnswerPolicy } from '../../src/modules/sellers/infrastructure/settings-review-answer-policy';
import type { MarketRegistry } from '../../src/platform/market-config/market-registry';

/** The answer time with no setting saved: the Market's own number of days. */
export const configReviewAnswer = (markets: MarketRegistry): ReviewAnswerPolicy =>
  new SettingsReviewAnswerPolicy(markets, {
    sellerAnswerDays: ({ market }) =>
      Promise.resolve(markets.get(market.marketId).sellers?.reviewAnswer.days ?? null),
  });
