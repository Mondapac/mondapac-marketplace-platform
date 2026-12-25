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
import { PROMOTIONS_REFERRAL_VIEW } from '../../contracts/permissions';
import { countReferralsToReview, type DiscountUseDependencies } from '../discount-use-flow';

/**
 * `promotions.count-referrals-to-review` (marketing plan PR 3.7): the buyer referrals held for an
 * admin, for the admin work queue. The key of the page it opens, `promotions.referral.view`,
 * platform admins only.
 */
export class CountReferralsToReview extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-referrals-to-review',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_VIEW.key] },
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
    return countReferralsToReview(this.deps, context, input);
  }
}
