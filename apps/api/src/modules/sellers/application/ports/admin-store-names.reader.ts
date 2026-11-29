import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** The two store names of one seller file, for the admin panels (BUG-043 follow-up). */
export interface AdminStoreNameRow {
  /** The public store name of the APPROVED revision (`public_store_name`), or null. */
  readonly approved: string | null;
  /** The store name of the file's draft (`store_name`, a clear column), or null when unset. */
  readonly file: string | null;
}

/**
 * The store names of seller files for an admin reader: one statement per batch on `sellers`' own
 * file rows. Only ids with a file in the Market are in the answer; an unknown id and an id of
 * another Market are not. Never the legal name, never an address. The caller bounds the list (at
 * most 100) and runs it in its open unit.
 */
export interface AdminStoreNamesReader {
  storeNames(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, AdminStoreNameRow>>;
}

export const ADMIN_STORE_NAMES_READER = Symbol('ADMIN_STORE_NAMES_READER');
