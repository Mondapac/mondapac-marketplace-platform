import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogFacade, OfferPostReviewReferralReason } from '../../../catalog';
import type { PostReviewFlagReason } from '../../domain/events';

/** Pricing's flag reasons, as catalog's post-publication review reasons. */
const CATALOG_REASON: Readonly<Record<PostReviewFlagReason, OfferPostReviewReferralReason>> = {
  'no-reference': 'price-no-reference',
  'reference-unavailable': 'price-reference-unavailable',
  'recheck-outside': 'price-recheck-outside',
};

/**
 * Hands one flag to catalog's post-publication review list, keyed on the first-price record: catalog
 * stores each (Offer, reason, record) once, so the same flag told twice answers `duplicate`.
 */
export function referToCatalog(
  catalog: Pick<CatalogFacade, 'referOfferForPostReview'>,
  context: CallContext,
  flag: {
    readonly offerId: Id<'Offer'>;
    readonly sellerId: Id<'Seller'>;
    readonly recordId: string;
    readonly reason: PostReviewFlagReason;
  },
) {
  return catalog.referOfferForPostReview(context, {
    offerId: flag.offerId,
    sellerId: flag.sellerId,
    reason: CATALOG_REASON[flag.reason],
    sourceRef: flag.recordId,
  });
}
