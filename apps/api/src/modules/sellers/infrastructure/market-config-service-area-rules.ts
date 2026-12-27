import type { MarketContext } from '@mondapac/shared-kernel';
import {
  courierOfFleet,
  type LiveCourierSwitches,
} from '../../../platform/market-config/courier-switches';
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
  readonly #rules = new Map<string, Omit<ServiceAreaRules, 'fleets'>>();

  constructor(
    private readonly markets: MarketRegistry,
    private readonly couriers: Pick<LiveCourierSwitches, 'isOn'>,
  ) {}

  rulesOf(market: MarketContext): ServiceAreaRules {
    const known = this.#rules.get(market.marketId);
    const config = this.markets.get(market.marketId);
    // An admin may switch a courier at any time, so this is asked again on each call.
    const fleets = cityFleetsOf(config, (fleet, atStart) => {
      const courier = courierOfFleet(fleet);
      return courier === undefined ? atStart : this.couriers.isOn(market.marketId, courier);
    });
    if (known !== undefined) return { ...known, fleets };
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
    const rules = Object.freeze({
      postcodePattern: address === undefined ? null : new RegExp(address.postcodePattern, 'u'),
      regions,
    });
    this.#rules.set(market.marketId, rules);
    return { ...rules, fleets };
  }
}
