import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REVIEWS_SELLER_VIEW } from '../../contracts/permissions';
import type { SellerStats } from '../../domain/seller-stats';
import type { ReviewsFailure } from '../failures';
import type { ReviewsDependencies } from '../reviews-dependencies';
import { sellerStats } from '../seller-flow';

/**
 * `reviews.view-seller-review-stats`: the numbers on top of the shop's Reviews page (averages over
 * 30 and 90 days, share answered and time to reply, "arrived in good order" with reasons). Counts
 * only, never a review's text or a buyer.
 */
export class ViewSellerReviewStats extends UseCase<void, SellerStats, ReviewsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.view-seller-review-stats',
    rule: { kind: 'permissions', allOf: [REVIEWS_SELLER_VIEW.key] },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return sellerStats(this.deps, context);
  }
}

export type { SellerStats } from '../../domain/seller-stats';
