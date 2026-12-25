import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type { SellerActivitiesSource } from '../application/ports/seller-activities.source';

/**
 * {@link SellerActivitiesSource} on `sellers.sellerBusinessActivities`. A refusal, a missing entry
 * or a thrown error is `null`, never an empty list.
 */
export class SellersActivitiesSource implements SellerActivitiesSource {
  constructor(private readonly sellers: SellersFacade) {}

  async activityIdsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<readonly Id<'BusinessActivity'>[] | null> {
    try {
      const answer = await this.sellers.sellerBusinessActivities(context, [sellerId]);
      return answer.ok ? (answer.value.get(sellerId)?.activityIds ?? null) : null;
    } catch {
      return null;
    }
  }
}
