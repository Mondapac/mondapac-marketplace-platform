import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type {
  ActivityMoveFailure,
  ActivityMoveResult,
  ActivitySellerUsage,
  SellerActivityReader,
  SellerActivityUnavailable,
} from '../application/ports/seller-activity.reader';
import type { SellerReviewActivitiesReader } from '../application/ports/seller-review-activities.reader';

/**
 * {@link SellerActivityReader} on `sellers.sellerBusinessActivities`. A refusal (another seller's
 * id, an admin request actor), a missing entry or a thrown error is `access.unavailable`: the
 * caller then allows no category (fail closed).
 */
export class SellersSellerActivityReader
  implements SellerActivityReader, SellerReviewActivitiesReader
{
  constructor(private readonly sellers: SellersFacade) {}

  async activityIdsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], SellerActivityUnavailable>> {
    try {
      const answer = await this.sellers.sellerBusinessActivities(context, [sellerId]);
      if (!answer.ok) return err({ code: 'access.unavailable' });
      const held = answer.value.get(sellerId);
      if (held === undefined) return err({ code: 'access.unavailable' });
      return ok(held.activityIds);
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }

  async requestedActivityIds(
    context: CallContext,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], SellerActivityUnavailable>> {
    try {
      const answer = await this.sellers.requestedBusinessActivities(context);
      return answer.ok ? ok(answer.value) : err({ code: 'access.unavailable' });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }

  /** The same read for an admin's Offer review (`sellerBusinessActivitiesForReview`). */
  async reviewActivityIdsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<readonly Id<'BusinessActivity'>[], SellerActivityUnavailable>> {
    try {
      const answer = await this.sellers.sellerBusinessActivitiesForReview(context, sellerId);
      if (!answer.ok) return err({ code: 'access.unavailable' });
      const held = answer.value.get(sellerId);
      if (held === undefined) return err({ code: 'access.unavailable' });
      return ok(held.activityIds);
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }

  async usageOf(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'BusinessActivity'>, ActivitySellerUsage>, SellerActivityUnavailable>
  > {
    try {
      const answer = await this.sellers.activityUsage(context, activityIds);
      return answer.ok ? ok(answer.value) : err({ code: 'access.unavailable' });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }

  async moveOff(
    context: CallContext,
    input: {
      readonly fromActivityId: Id<'BusinessActivity'>;
      readonly replacementActivityId: Id<'BusinessActivity'> | null;
      readonly reason: string;
    },
  ): Promise<Result<ActivityMoveResult, ActivityMoveFailure>> {
    try {
      const answer = await this.sellers.moveSellersOffActivity(context, input);
      if (answer.ok) return ok(answer.value);
      if (answer.error.code === 'access.denied') return err({ code: 'access.denied' });
      if (answer.error.code === 'validation.failed') {
        return err({ code: 'validation.failed', fields: answer.error.fields });
      }
      return err({ code: 'access.unavailable' });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
