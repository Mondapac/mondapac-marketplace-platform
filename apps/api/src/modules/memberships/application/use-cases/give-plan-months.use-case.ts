import { err, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { Logger } from '@nestjs/common';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  GivenPlanMonths,
  PlanMonthsOrder,
  PlanMonthsRefusal,
} from '../../contracts/memberships-rewards.facade';
import type { CountingDependencies } from '../counting/counting-dependencies';
import { givePlanMonths } from '../plan-months';

/** Without these no months can have been given: the look-up of the redemption needs them. */
const isNamed = ({ redemptionId, accountId, planId }: PlanMonthsOrder): boolean =>
  [redemptionId, accountId, planId].every((id) => parseId(id).ok);

/**
 * `memberships.give-plan-months`: gives a buyer months of a level that points were taken for. Safe to
 * run twice and concurrently: the redemption is the key. Rule `system`.
 */
export class GivePlanMonths extends UseCase<PlanMonthsOrder, GivenPlanMonths, PlanMonthsRefusal> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.give-plan-months',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('GivePlanMonths');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CountingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    order: PlanMonthsOrder,
  ): Promise<Result<GivenPlanMonths, PlanMonthsRefusal>> {
    if (!isNamed(order)) return err({ retry: false, code: 'validation.failed' });
    const result = await givePlanMonths(this.deps, context, order);
    this.#logger.log({
      msg: 'memberships.give-plan-months',
      outcome: result.ok ? 'given' : result.error.code,
      redemptionId: order.redemptionId,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
