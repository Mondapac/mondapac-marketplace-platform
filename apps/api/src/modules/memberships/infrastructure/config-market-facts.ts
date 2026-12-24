import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MarketFacts } from '../application/ports/market-facts';

/** {@link MarketFacts} from Market configuration. */
export class ConfigMarketFacts implements MarketFacts {
  constructor(private readonly markets: MarketRegistry) {}

  of(market: MarketContext) {
    const { timezone, defaultCurrency, defaultLocale, promotions } = this.markets.get(
      market.marketId,
    );
    return {
      timeZone: timezone,
      currency: defaultCurrency,
      defaultLocale,
      // The Market's one flag for it; a Market without promotions has no ruling.
      gstRulingConfirmed: promotions?.gstRulingConfirmed ?? false,
    };
  }
}
