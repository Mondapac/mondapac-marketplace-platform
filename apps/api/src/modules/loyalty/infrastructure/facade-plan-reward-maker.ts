import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { MembershipsRewardsFacade } from '../../memberships';
import type { BenefitOf, RewardMaker, RewardOrder } from '../application/ports/reward-makers';

/** Months of a level as a reward, on `memberships`' facade, which keeps the contract's rules itself. */
export class FacadePlanRewardMaker implements RewardMaker<'PLAN'> {
  constructor(private readonly memberships: MembershipsRewardsFacade) {}

  offered(context: CallContext, benefits: readonly BenefitOf<'PLAN'>[]) {
    return this.memberships.ownPlanMonthsOffered(
      context,
      benefits.map(({ planId }) => planId),
    );
  }

  async make(
    context: CallContext,
    { redemptionId, accountId, benefit, requestedAt }: RewardOrder<'PLAN'>,
  ) {
    const { planId, months, freeDeliveriesPerMonth } = benefit;
    const given = await this.memberships.givePlanMonths(context, {
      redemptionId,
      accountId,
      planId,
      months,
      freeDeliveriesPerMonth,
      requestedAt,
    });
    return given.ok ? ok({ madeId: given.value.sourceId }) : given;
  }
}
