import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type {
  DiscountCostFailure,
  RunningDiscounts,
} from '../../contracts/promotions-reporting.facade';
import {
  runningDiscounts,
  type DiscountUseDependencies,
  type RunningDiscountsInput,
} from '../discount-use-flow';

/**
 * `promotions.list-running-discounts` (marketing plan PR 0.8): the discounts running now with who
 * pays, the budget and the end, for Analytics > Marketing. The keys of `promotions.sum-discount-cost`
 * (a budget's spend is money); a platform admin acting as themselves only.
 */
export class ListRunningDiscounts extends UseCase<
  RunningDiscountsInput,
  RunningDiscounts,
  DiscountCostFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-running-discounts',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DiscountUseDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RunningDiscountsInput,
  ): Promise<Result<RunningDiscounts, DiscountCostFailure>> {
    return runningDiscounts(this.deps, context, input);
  }
}
