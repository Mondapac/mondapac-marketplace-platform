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

/** `catalog.admin-diet-review-approve`: the facts read as the label; their permissive facts show. */
export class AdminDietReviewApprove extends UseCase<
  DietReviewDecisionInput,
  DietReviewDecided,
  DietReviewDecisionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-diet-review-approve',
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
    return decideDietReview(this.deps, context, input, 'approve');
  }
}
