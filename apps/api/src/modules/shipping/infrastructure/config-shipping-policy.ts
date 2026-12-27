import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { normalisePostcode } from '../../../platform/market-config/postcode-entry';
import { regionOfPostcode } from '../../../platform/market-config/postcode-regions';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type {
  DeliveryAnswer,
  DeliveryAreaOutlines,
  ShippingPolicy,
} from '../application/ports/shipping-policy';

/**
 * The Market's settings for shipping: delivery prices are in the Market's default currency and the
 * delivery area is the ServiceAreas open for delivery. The limits an admin changes are
 * `DeliveryLimits`.
 */
export class ConfigShippingPolicy implements ShippingPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaReader,
  ) {}

  currency(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultCurrency;
  }

  timeZone(market: MarketContext): string {
    return this.markets.get(market.marketId).timezone;
  }

  async deliversTo(market: MarketContext, postcode: string): Promise<boolean> {
    return ((await this.deliveryAnswer(market, postcode))?.area ?? null) !== null;
  }

  async deliveryAnswer(market: MarketContext, postcode: string): Promise<DeliveryAnswer | null> {
    try {
      const areas = await this.areas.directoryOf(market);
      const area = areas.areaFor(market.marketId, postcode);
      return { area: area?.deliveryEnabled === true ? area.code : null };
    } catch {
      return null;
    }
  }

  async deliveryAreaOutlines(market: MarketContext): Promise<DeliveryAreaOutlines> {
    try {
      return await this.areas.deliveryMap(market);
    } catch {
      return { areas: [], source: null };
    }
  }

  fleetNoUpdateMinutes(market: MarketContext): number {
    return this.markets.get(market.marketId).shipping?.fleetNoUpdateMinutes ?? 30;
  }

  regionOfPostcode(market: MarketContext, postcode: string): string | null {
    // The table holds postcodes in capitals without spaces, as an area's postcodes are compared.
    return regionOfPostcode(
      this.markets.get(market.marketId).shipping?.postcodeRegions,
      normalisePostcode(postcode),
    );
  }
}
