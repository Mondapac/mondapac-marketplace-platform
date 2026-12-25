import type { MarketContext } from '@mondapac/shared-kernel';

/** The delivery zones a LOCAL campaign may name: the Market's service areas (ADR-0060). */
export interface DeliveryZones {
  /** The codes of the areas that are not archived; also inside a unit. A failed read throws. */
  codesOf(market: MarketContext): Promise<ReadonlySet<string>>;
}

export const DELIVERY_ZONES = Symbol('MARKETING_DELIVERY_ZONES');
