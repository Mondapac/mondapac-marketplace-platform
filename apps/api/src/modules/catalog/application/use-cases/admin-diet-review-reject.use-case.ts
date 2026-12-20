import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import {
  decideDietReview,
  type DietReviewDecided,
  type DietReviewDecisionDependencies,
  type DietReviewDecisionFailure,
  type DietReviewDecisionInput,
} from '../diet-review/diet-review-decision';

/**
 * `catalog.admin-diet-review-reject`: the facts do not stand (a reason code); their permissive facts
 * stay hidden until the seller publishes changed facts, which open a new row.
 */
export class AdminDietReviewReject extends UseCase<
  DietReviewDecisionInput,
  DietReviewDecided,
  DietReviewDecisionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-diet-review-reject',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DietReviewDecisionDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DietReviewDecisionInput,
  ): Promise<Result<DietReviewDecided, DietReviewDecisionFailure>> {
    return decideDietReview(this.deps, context, input, 'reject');
  }
}
