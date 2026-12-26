import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** What a seller did in the catalogue before it was approved. */
export interface SellerProductDraftWork {
  /** The last change of a product, its draft content or its photos. */
  readonly lastWorkAt: Temporal.Instant | null;
  /** A product or an Offer of the seller was sent, published or put on a shared product. */
  readonly beyondDraft: boolean;
}

/** For the purge of abandoned seller applications (seller sign-up PR 0.6b). Not exposed over HTTP. */
export interface CatalogSellerDraftsFacade {
  /**
   * The work of at most 200 sellers; one that never had a product is absent. Rule `system`. Ids,
   * times and one flag only.
   */
  sellerDraftWork(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerProductDraftWork>, { readonly code: string }>>;
}

export const CATALOG_SELLER_DRAFTS_FACADE = Symbol('CATALOG_SELLER_DRAFTS_FACADE');
