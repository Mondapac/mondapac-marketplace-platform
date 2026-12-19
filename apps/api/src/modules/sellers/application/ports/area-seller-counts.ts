import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * How many sellers of the Market each service area holds (ADR-0060 phase 2): seller files whose
 * stored area code (`seller_files.service_area_code`) names the area, drafts included, as the
 * Sellers list counts them under its area filter. An area with none is absent. Read in the
 * caller's unit; a read error is thrown.
 */
export interface AreaSellerCounts {
  countsOf(market: MarketContext): Promise<ReadonlyMap<string, number>>;
}

export const AREA_SELLER_COUNTS = Symbol('AREA_SELLER_COUNTS');
