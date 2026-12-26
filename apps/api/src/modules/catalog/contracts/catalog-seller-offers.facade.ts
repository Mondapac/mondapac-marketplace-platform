import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CatalogBatchTooLarge, CatalogValidationFailed } from './catalog.facade';

/** At most this many ids per call; a caller with more asks again. */
export const MAX_ACTIVE_OFFER_SELLER_IDS = 5000;

/** How many active Offers each distinct requested seller has: 0 for a seller with none. */
export type ActiveOfferCounts = ReadonlyMap<Id<'Seller'>, number>;

/**
 * The Offers per seller, in bulk, for the admin reports composed in `dashboard` (seller map PR 3).
 * Not exposed over HTTP.
 */
export interface CatalogSellerOffersFacade {
  /**
   * `activeOfferCounts`: an active Offer is one that catalog lists, so published and without an
   * off-sale cause (a paused or retired product, a suspended tag, …). Only catalog's own state is
   * read: stock, price, the culture a buyer looks at, the Variants a seller switched off and
   * whether the seller may sell now are not. An unknown id and another Market's id answer 0, like a seller
   * without Offers. Rule `permissions [sellers.seller.view,
   * catalog.product.view]`. More than
   * {@link MAX_ACTIVE_OFFER_SELLER_IDS} ids is `batch.too-large` and a malformed one
   * `validation.failed`, both refused whole before any read. A failed read rejects: never a 0.
   */
  activeOfferCounts(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ActiveOfferCounts, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  >;
}

/** Nest token of the {@link CatalogSellerOffersFacade}, provided and exported by `CatalogModule`. */
export const CATALOG_SELLER_OFFERS_FACADE = Symbol('CATALOG_SELLER_OFFERS_FACADE');
