import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The lock of a Market's set of ServiceAreas (ADR-0060 decision 7), taken in the open read-write
 * unit before any area or seller-file row: `exclusive` by the seed and every area change, `shared`
 * by a seller's own address save, the submit and the postcode fill job (phase 4), so they do not
 * queue behind each other. Held until the unit ends; a wait past the lock timeout
 * ends the unit as a conflict.
 */
export interface ServiceAreaSetLock {
  lock(market: MarketContext, mode: 'shared' | 'exclusive'): Promise<void>;
}

export const SERVICE_AREA_SET_LOCK = Symbol('SERVICE_AREA_SET_LOCK');
