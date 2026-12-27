import type { MarketContext } from '@mondapac/shared-kernel';
import type { Connections } from '../../../platform/connections/connections';
import type { BuyerMapKey, BuyerMapKeySource } from '../application/ports/buyer-map-key-source';

/** {@link BuyerMapKeySource} on Settings > Connections (ADR-0080). The panel's token stays out. */
export class ConnectionBuyerMapKeySource implements BuyerMapKeySource {
  constructor(private readonly connections: Connections) {}

  of(market: MarketContext): BuyerMapKey {
    const key = this.connections.stateOf(market.marketId, 'mapbox-maps');
    if (key.source === 'none') return { state: key.reason === 'not-set' ? 'server' : 'off' };
    return {
      state: 'panel',
      token: key.values.get('site-token'),
      style: key.values.get('site-style'),
    };
  }
}
