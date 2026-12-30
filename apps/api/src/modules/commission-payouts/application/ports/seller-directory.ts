import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Whether a seller exists in the context's Market (sellers' `sellerSummaries`, fail closed). */
export interface SellerDirectory {
  exists(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean | 'unavailable'>;
  /** Whether this case of a seller without a payout account is in review now. System actor. */
  inPayoutReview(
    context: CallContext,
    sellerId: Id<'Seller'>,
    caseId: Id,
  ): Promise<boolean | 'unavailable'>;
}

export interface ApprovedSellers {
  /** Every approved seller of the Market, for an admin's count. */
  approved(context: CallContext): Promise<ReadonlySet<Id<'Seller'>> | 'unavailable'>;
}

export const SELLER_DIRECTORY = Symbol('COMMISSION_PAYOUTS_SELLER_DIRECTORY');
