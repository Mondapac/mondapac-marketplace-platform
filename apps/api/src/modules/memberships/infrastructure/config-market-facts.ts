import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { topicsAreOpen, type AdviserTopicsFacade } from '../../tax/contracts/adviser-topics.contract';
import type { MarketFacts } from '../application/ports/market-facts';

/** {@link MarketFacts} from Market configuration. */
export class ConfigMarketFacts implements MarketFacts {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  async taxConfirmed(context: CallContext): Promise<boolean> {
    const { promotions } = this.markets.get(context.market.marketId);
    // The topic is asked only once the Market's own flag is on: both locks are needed.
    if (promotions?.gstRulingConfirmed !== true) return false;
    return topicsAreOpen(this.tax, context, ['platform-discounts', 'gifts-and-credit']);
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
