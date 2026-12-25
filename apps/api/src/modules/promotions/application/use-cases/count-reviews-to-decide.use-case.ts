import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../../platform/work-queue/work-queue-count';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import { countReviewsToDecide, type DiscountUseDependencies } from '../discount-use-flow';

/**
 * `promotions.count-reviews-to-decide` (marketing plan PR 0.8): the seller promotions waiting for a
 * review, for the admin work queue. Key `promotions.promotion.manage`, platform admins only.
 */
export class CountReviewsToDecide extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-reviews-to-decide',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DiscountUseDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countReviewsToDecide(this.deps, context, input);
  }
}
