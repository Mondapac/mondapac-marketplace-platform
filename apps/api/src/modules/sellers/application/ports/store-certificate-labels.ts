import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { StoreCertificateLabel } from '../../domain/published-store';

/**
 * The certificate labels of a store page: the certification types the seller holds a valid,
 * platform-reviewed certificate of now, named in the buyer's language. Third-party document types
 * only (CERT-24: a self-declared type is the seller's own claim, not a checked certificate). It
 * says what the store holds and nothing about a product: a tag on an Offer is decided by
 * certification's `evaluateClaims` alone.
 *
 * Bound to certification's facade by `SellerStoreProfileModule` (certification imports sellers).
 */
export interface StoreCertificateLabels {
  /**
   * The labels in type code order; empty when the store holds none, `null` when that could not be
   * read (never "none"). Each text is in the first of `locales` the type has, else in any it has.
   */
  heldBy(
    context: CallContext,
    sellerId: Id<'Seller'>,
    locales: readonly string[],
  ): Promise<readonly StoreCertificateLabel[] | null>;
}

export const STORE_CERTIFICATE_LABELS = Symbol('STORE_CERTIFICATE_LABELS');
