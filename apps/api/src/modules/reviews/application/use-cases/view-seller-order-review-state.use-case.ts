import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerOrderReviewState } from '../../contracts/reviews.facade';
import {
  sellerOrderReviewState,
  type ReviewRequestStateFailure,
  type ReviewRequestStateInput,
} from '../review-request-flow';
import type { ReviewsDependencies } from '../reviews-dependencies';

/**
 * `reviews.view-seller-order-review-state`: whether the buyer of a delivered seller order may
 * still be asked for a review (`open`), already reviewed it (`reviewed`), or not (`closed`), for
 * notifications' "How was your order?" mail (reviews v2 phase 5; rule `system`).
 */
export class ViewSellerOrderReviewState extends UseCase<
  ReviewRequestStateInput,
  SellerOrderReviewState,
  ReviewRequestStateFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.view-seller-order-review-state',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReviewRequestStateInput) {
    return sellerOrderReviewState(this.deps, context, input);
  }
}
