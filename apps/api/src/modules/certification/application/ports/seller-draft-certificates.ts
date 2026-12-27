import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerCertificateDraftWork } from '../../contracts/certification-seller-drafts.facade';

/** What a purge removed. */
export interface PurgedCertificates {
  readonly certificates: number;
  readonly issuerRequests: number;
  /** The encrypted files to delete once the unit has committed. */
  readonly objectKeys: readonly string[];
}

/** The certificates and issuer requests of sellers that were never approved, in the open unit. */
export interface SellerDraftCertificates {
  /** The caller bounds the list; a seller with nothing is absent. */
  workOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerCertificateDraftWork>>;

  /**
   * Marks the seller as purged, which alone lets the database delete, and deletes every row
   * `certification` holds of the seller: certificates with their submissions, answers, files and
   * reviews, issuer requests, the keyed index rows and the draft quota. The database refuses the mark
   * for a seller with a certificate that was ever approved. A repeat finds nothing.
   */
  purge(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    mark: { readonly at: Temporal.Instant; readonly causeEventId: string },
  ): Promise<PurgedCertificates>;
}

export const SELLER_DRAFT_CERTIFICATES = Symbol('SELLER_DRAFT_CERTIFICATES');
