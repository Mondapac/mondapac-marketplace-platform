import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { cityFleetsOf } from '../../../platform/market-config/service-area-fleets';
import type {
  ServiceAreaRuleSource,
  ServiceAreaRules,
} from '../application/ports/service-area-rules';

/**
 * {@link ServiceAreaRuleSource} on the Market's configuration, checked at boot: the `sellers`
 * address postcode pattern and the `shipping.postcodeRegions` table (else the address regions,
 * unchecked ranges). A Market without a `sellers` section has no pattern.
 */
export class MarketConfigServiceAreaRules implements ServiceAreaRuleSource {
  readonly #rules = new Map<string, ServiceAreaRules>();

  constructor(private readonly markets: MarketRegistry) {}

  rulesOf(market: MarketContext): ServiceAreaRules {
    const known = this.#rules.get(market.marketId);
    if (known !== undefined) return known;
    const config = this.markets.get(market.marketId);
    const address = config.sellers?.address;
    const table = config.shipping?.postcodeRegions;
    const regions = new Map<string, readonly (readonly [string, string])[]>();
    if (table !== undefined) {
      for (const [region, ranges] of Object.entries(table)) {
        regions.set(region, Object.freeze(ranges.map(([from, to]) => [from, to] as const)));
      }
    } else {
      for (const region of address?.regions ?? []) regions.set(region, Object.freeze([]));
    }
    const rules: ServiceAreaRules = Object.freeze({
      postcodePattern: address === undefined ? null : new RegExp(address.postcodePattern, 'u'),
      regions,
      fleets: cityFleetsOf(config),
    });
    this.#rules.set(market.marketId, rules);
    return rules;
  }
}
