import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { BuyerPlans } from '../application/ports/buyer-plans';

/**
 * {@link BuyerPlans} that know nothing (fail closed) until `LoyaltyPlanRewardModule` binds the real
 * facades at start: `LoyaltyModule` is a leaf and cannot import memberships.
 */
export class LateBoundBuyerPlans implements BuyerPlans {
  #bound: BuyerPlans | null = null;

  bind(plans: BuyerPlans): void {
    this.#bound = plans;
  }

  planNow(context: CallContext, accountId: Id<'Account'>) {
    return this.#bound === null
      ? Promise.resolve('unknown' as const)
      : this.#bound.planNow(context, accountId);
  }

  named(context: CallContext, planIds: readonly Id<'MembershipPlan'>[]) {
    return this.#bound === null ? Promise.resolve([]) : this.#bound.named(context, planIds);
  }
}
