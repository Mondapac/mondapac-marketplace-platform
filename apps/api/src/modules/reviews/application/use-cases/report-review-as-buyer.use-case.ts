import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { reportReviewAsBuyer, type BuyerReportInput } from '../buyer-report-flow';
import type { ReviewsFailure } from '../failures';
import type { ReviewsDependencies } from '../reviews-dependencies';

/**
 * `reviews.report-review-as-buyer`: the signed-in buyer reports a published review with a reason
 * code (once; idempotent). It never hides the review; enough reports put it in the admin queue.
 */
export class ReportReviewAsBuyer extends UseCase<
  BuyerReportInput,
  { readonly reported: true },
  ReviewsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reviews.report-review-as-buyer',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: BuyerReportInput) {
    return reportReviewAsBuyer(this.deps, context, input);
  }
}
