import type { MarketContext } from '@mondapac/shared-kernel';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type { DeliveryZones } from '../application/ports/delivery-zones';

/** {@link DeliveryZones} on the Market's service areas. */
export class ServiceAreaDeliveryZones implements DeliveryZones {
  constructor(private readonly areas: Pick<ServiceAreaReader, 'directoryOf'>) {}

  async codesOf(market: MarketContext): Promise<ReadonlySet<string>> {
    const directory = await this.areas.directoryOf(market);
    return new Set(directory.areasOf(market.marketId).map((area) => area.code));
  }
}
