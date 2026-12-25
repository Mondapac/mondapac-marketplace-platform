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
import { countBudgetsNearLimit, type DiscountUseDependencies } from '../discount-use-flow';

/**
 * `promotions.count-budgets-near-limit` (marketing plan PR 0.8): the running discounts that used 80%
 * of their budget or more, the first-order discount against this month's, for the admin work queue.
 * Key `promotions.promotion.manage`, platform admins only.
 */
export class CountBudgetsNearLimit extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-budgets-near-limit',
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
    return countBudgetsNearLimit(this.deps, context, input);
  }
}
