import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { countAdminWorkQueue } from '../../../../platform/work-queue/count-work-queue';
import type {
  WorkQueueCount,
  WorkQueueCountQuery,
} from '../../../../platform/work-queue/work-queue-count';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';

/**
 * `marketing.count-referrals-to-review` (marketing plan PR 3.7): the shop referrals held for an
 * admin, for the admin work queue, also while the Market's switch is off. The key of the page it
 * opens, `marketing.seller-referral.view`, platform admins only.
 */
export class CountShopReferralsToReview extends UseCase<
  WorkQueueCountQuery,
  WorkQueueCount,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.count-referrals-to-review',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: WorkQueueCountQuery,
  ): Promise<Result<WorkQueueCount, AccessDenied>> {
    return countAdminWorkQueue(
      { unitOfWork: this.deps.unitOfWork, counts: this.deps.referrals },
      context,
      input,
      (referrals) => referrals.held(context.market, input.staleBefore),
    );
  }
}
