import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** What a seller did with prices before it was approved. */
export interface SellerPriceDraftWork {
  readonly lastWorkAt: Temporal.Instant | null;
  /** The seller has a special price or a cost, which only an approved seller can set. */
  readonly beyondDraft: boolean;
}

/** For the purge of abandoned seller applications (seller sign-up PR 0.6b). Not exposed over HTTP. */
export interface PricingSellerDraftsFacade {
  /** At most 200 sellers; one without a price is absent. Rule `system`. No amount and no cost. */
  sellerDraftWork(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerPriceDraftWork>, { readonly code: string }>>;
}

export const PRICING_SELLER_DRAFTS_FACADE = Symbol('PRICING_SELLER_DRAFTS_FACADE');
