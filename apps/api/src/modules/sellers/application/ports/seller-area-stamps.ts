import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Sealed } from '../../domain/sealed';

/** A seller file whose operating address is saved but whose clear postcode is not yet stored. */
export interface UnfilledPostcode {
  readonly sellerId: Id<'Seller'>;
  readonly address: Sealed<'address'>;
}

/**
 * The stored ServiceArea code of the Market's seller files (`seller_files.service_area_code`) and
 * the clear operating postcode it is computed from (ADR-0060 decision 7). Every call runs in the
 * caller's unit; the caller holds the Market's area-set lock for a write. A read error is thrown.
 */
export interface SellerAreaStamps {
  /**
   * Files with an operating address and no clear postcode, in seller id order after `after`, at
   * most `limit`: the fill job's page. The address stays sealed; the caller opens it outside any
   * read-write unit.
   */
  unfilled(
    market: MarketContext,
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly UnfilledPostcode[]>;

  /**
   * Stores the clear postcode read from `address` and the area code it falls in, only while the
   * file still holds that very address and no postcode (a save meanwhile wrote both itself).
   * False when nothing was written. The version is left alone: no draft content changes.
   */
  fill(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    write: {
      readonly address: Sealed<'address'>;
      readonly operatingPostcode: string;
      readonly serviceAreaCode: string | null;
    },
  ): Promise<{ readonly written: boolean; readonly codeBefore: string | null }>;
}

export const SELLER_AREA_STAMPS = Symbol('SELLER_AREA_STAMPS');
