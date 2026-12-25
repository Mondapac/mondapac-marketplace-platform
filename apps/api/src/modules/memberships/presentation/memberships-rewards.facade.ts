import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { GivePlanMonths } from '../application/use-cases/give-plan-months.use-case';
import type { ReadOwnPlanMonths } from '../application/use-cases/read-own-plan-months.use-case';
import type {
  GivenPlanMonths,
  MembershipsRewardsFacade,
  PlanMonthsOrder,
  PlanMonthsRefusal,
} from '../contracts/memberships-rewards.facade';

/** {@link MembershipsRewardsFacade} over its two use cases. */
export class MembershipsRewardsFacadeImplementation implements MembershipsRewardsFacade {
  constructor(
    private readonly offered: ReadOwnPlanMonths,
    private readonly give: GivePlanMonths,
  ) {}

  async ownPlanMonthsOffered(
    context: CallContext,
    planIds: readonly Id<'MembershipPlan'>[],
  ): Promise<readonly boolean[]> {
    const result = await this.offered.execute(context, { planIds });
    return result.ok ? result.value : planIds.map(() => false);
  }

  async givePlanMonths(
    context: CallContext,
    order: PlanMonthsOrder,
  ): Promise<Result<GivenPlanMonths, PlanMonthsRefusal>> {
    const result = await this.give.execute(context, order);
    // A refusal of the gate says nothing about the redemption: ask again.
    return result.ok || 'retry' in result.error
      ? (result as Result<GivenPlanMonths, PlanMonthsRefusal>)
      : err({ retry: true, code: result.error.code });
  }
}
