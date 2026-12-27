import type { MarketContext } from '@mondapac/shared-kernel';
import type { Connections } from '../../../platform/connections/connections';
import type { StreetMap, StreetMapSource } from '../application/ports/street-map-source';

/** {@link StreetMapSource} on Settings > Connections (ADR-0080). The buyer site's token stays out. */
export class ConnectionStreetMapSource implements StreetMapSource {
  constructor(private readonly connections: Connections) {}

  of(market: MarketContext): StreetMap {
    const key = this.connections.stateOf(market.marketId, 'mapbox-maps');
    if (key.source === 'none') return { state: key.reason === 'not-set' ? 'server' : 'off' };
    return {
      state: 'panel',
      token: key.values.get('panel-token'),
      lightStyle: key.values.get('panel-light-style'),
      darkStyle: key.values.get('panel-dark-style'),
    };
  }
}
