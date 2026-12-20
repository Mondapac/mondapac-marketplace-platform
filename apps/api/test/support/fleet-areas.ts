import type { MarketContext } from '@mondapac/shared-kernel';
import type { CarrierGateway } from '../../src/modules/shipping/application/ports/carrier-gateway';

/**
 * The fleets' areas as the registered gateways declare them, as the ServiceArea store would hold
 * them after an admin chose the same (ADR-0060 phase 5): for unit tests whose fake gateways or
 * configured fleets name their own areas. Read at each question, so a test that changes what a
 * gateway declares changes the coverage too.
 */
export const declaredFleetAreas =
  (fleets: () => { all(): readonly CarrierGateway[] }) =>
  (market: MarketContext): ReadonlyMap<string, readonly string[]> => {
    const byArea = new Map<string, string[]>();
    for (const gateway of fleets().all()) {
      const declared = gateway.capabilities(market);
      if (declared === null || declared.outsideCityAreasOnly) continue;
      for (const area of declared.serviceAreas) {
        byArea.set(area, [...(byArea.get(area) ?? []), gateway.fleet]);
      }
    }
    return byArea;
  };
