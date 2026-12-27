import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';

/** What a seller did with certificates before it was approved. */
export interface SellerCertificateDraftWork {
  /** The last change of a certificate, or the last request for a missing issuer or its answer. */
  readonly lastWorkAt: Temporal.Instant | null;
  /** A certificate of the seller was approved once, which only an approved seller can have. */
  readonly beyondDraft: boolean;
}

/** For the purge of abandoned seller applications (seller sign-up). Not exposed over HTTP. */
export interface CertificationSellerDraftsFacade {
  /**
   * The work of at most 200 sellers; one without a certificate or a request is absent. Rule `system`.
   * Ids, times and one flag only.
   */
  sellerDraftWork(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'Seller'>, SellerCertificateDraftWork>, { readonly code: string }>
  >;
}

export const CERTIFICATION_SELLER_DRAFTS_FACADE = Symbol('CERTIFICATION_SELLER_DRAFTS_FACADE');
