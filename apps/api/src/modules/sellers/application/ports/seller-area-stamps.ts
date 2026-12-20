import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Sealed } from '../../domain/sealed';

/** A seller file whose operating address is saved but whose clear postcode is not yet stored. */
export interface UnfilledPostcode {
  readonly sellerId: Id<'Seller'>;
  readonly address: Sealed<'address'>;
}

/** One seller file as an area change sees it (ADR-0060 decision 7). */
export interface SellerAreaStamp {
  readonly sellerId: Id<'Seller'>;
  /** The clear operating postcode; null when not saved since phase 4 and not filled yet. */
  readonly operatingPostcode: string | null;
  readonly serviceAreaCode: string | null;
  /** The store name the seller entered (clear), for the admin's list; null when none. */
  readonly storeName: string | null;
}

/** A seller whose stored area code an area change replaces. */
export interface AreaCodeChange {
  readonly sellerId: Id<'Seller'>;
  readonly from: string | null;
  readonly to: string | null;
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

  /**
   * Every file of the Market that has a clear postcode or a stored area code, in seller id order:
   * what an area change places again. Drafts included (they are counted per area too).
   */
  stampsOf(market: MarketContext): Promise<readonly SellerAreaStamp[]>;

  /**
   * Sets each file's area code from `from` to `to`, in seller id order (the order every area change
   * writes in), only where the file still holds `from`. Answers how many rows changed. The version
   * is left alone: only an address save writes the code otherwise, and it waits for the exclusive
   * area-set lock the caller holds.
   */
  restamp(market: MarketContext, changes: readonly AreaCodeChange[]): Promise<number>;
}

export const SELLER_AREA_STAMPS = Symbol('SELLER_AREA_STAMPS');
