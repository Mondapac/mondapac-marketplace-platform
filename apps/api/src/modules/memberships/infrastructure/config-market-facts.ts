import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  topicsAreOpen,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import type { MarketFacts } from '../application/ports/market-facts';

/** {@link MarketFacts} from Market configuration. */
export class ConfigMarketFacts implements MarketFacts {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  taxConfirmed(context: CallContext): Promise<boolean> {
    return topicsAreOpen(this.tax, context, [
      'platform-discounts',
      'platform-free-delivery',
      'gifts-and-credit',
    ]);
  }

  of(market: MarketContext) {
    const { timezone, defaultCurrency, defaultLocale } = this.markets.get(market.marketId);
    return {
      timeZone: timezone,
      currency: defaultCurrency,
      defaultLocale,
    };
  }
}
