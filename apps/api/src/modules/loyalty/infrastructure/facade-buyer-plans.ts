import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { MembershipsFacade, MembershipsRewardsFacade } from '../../memberships';
import type { BuyerPlans } from '../application/ports/buyer-plans';

/** {@link BuyerPlans} on the facades of memberships. */
export class FacadeBuyerPlans implements BuyerPlans {
  constructor(
    private readonly memberships: Pick<MembershipsFacade, 'buyerLevel'>,
    private readonly rewards: Pick<MembershipsRewardsFacade, 'ownPlanNames'>,
  ) {}

  async planNow(context: CallContext, accountId: Id<'Account'>) {
    const level = await this.memberships.buyerLevel(context, accountId);
    if (level.state === 'unknown') return 'unknown';
    return level.state === 'none' ? null : level.planRef.id;
  }

  named(context: CallContext, planIds: readonly Id<'MembershipPlan'>[]) {
    return this.rewards.ownPlanNames(context, planIds);
  }
}
