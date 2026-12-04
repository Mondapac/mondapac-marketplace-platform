import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { regionOfPostcode } from '../../../platform/market-config/postcode-regions';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { DeliveryAreaOutlines, ShippingPolicy } from '../application/ports/shipping-policy';

/**
 * The Market's settings for shipping: delivery prices are in the Market's default currency, the
 * delivery area is the ServiceAreas open for delivery, and the cap on a fallback fleet's extra cost
 * and the sanity range of a quote come from the `shipping` section.
 */
export class ConfigShippingPolicy implements ShippingPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
  ) {}

  currency(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultCurrency;
  }

  timeZone(market: MarketContext): string {
    return this.markets.get(market.marketId).timezone;
  }

  deliversTo(market: MarketContext, postcode: string): boolean {
    return this.areas.areaFor(market.marketId, postcode)?.deliveryEnabled === true;
  }

  deliveryAreaOutlines(market: MarketContext): DeliveryAreaOutlines {
    return this.areas.deliveryMap(market.marketId);
  }

  fleetFallbackCapMinor(market: MarketContext): number {
    return this.markets.get(market.marketId).shipping?.fleetFallbackAbsorbCapMinor ?? 0;
  }

  fleetNoUpdateMinutes(market: MarketContext): number {
    return this.markets.get(market.marketId).shipping?.fleetNoUpdateMinutes ?? 30;
  }

  quoteBounds(market: MarketContext) {
    return this.markets.get(market.marketId).shipping?.realTimeCarrier?.quoteBounds ?? null;
  }

  regionOfPostcode(market: MarketContext, postcode: string): string | null {
    return regionOfPostcode(this.markets.get(market.marketId).shipping?.postcodeRegions, postcode);
  }
}
