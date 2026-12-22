import type { MarketId } from '@mondapac/shared-kernel';

/**
 * The Market's IANA time zone, in which a showcase's weekly recurrence is counted (phase 5). A
 * weekly slot is a Market-wide time ("Fridays 18:00-22:00"), so the Market's zone applies, not a
 * seller's (ADR-0005: the Market's zone is the owning party's here). Null for a Market this Region
 * Stack does not host: a recurring showcase is then not shown (fail closed).
 */
export interface MarketZones {
  zoneOf(market: MarketId): string | null;
}

export const MARKET_ZONES = Symbol('STOREFRONT_MARKET_ZONES');
