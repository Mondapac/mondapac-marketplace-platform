import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type { SellerStanding } from '../application/ports/seller-standing';

/** {@link SellerStanding} on the sellers facade: the file, and identity's approval behind it. */
export class SellersSellerStanding implements SellerStanding {
  constructor(private readonly sellers: SellersFacade) {}

  async standingOf(context: CallContext, sellerId: Id<'Seller'>) {
    const summaries = await this.sellers.sellerSummaries(context, [sellerId]);
    if (!summaries.ok) return 'unavailable' as const;
    if (!summaries.value.some((row) => row.sellerId === sellerId && row.exists)) {
      return 'unknown' as const;
    }
    const eligibility = await this.sellers.sellingEligibility(context, [sellerId], 'approved');
    if (!eligibility.ok) return 'unavailable' as const;
    return eligibility.value.get(sellerId)?.approved === true
      ? ('active' as const)
      : ('inactive' as const);
  }
}
