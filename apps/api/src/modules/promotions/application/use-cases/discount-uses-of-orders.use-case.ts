import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CreditReportFailure,
  OrderDiscountUse,
} from '../../contracts/promotions-reporting.facade';
import {
  discountUsesOfOrders,
  type DiscountUseDependencies,
  type DiscountUsesOfOrdersInput,
} from '../discount-use-flow';

/**
 * `promotions.discount-uses-of-orders` (marketing plan PR 0.8): every discount some paid orders took
 * and what each took from each seller, for reporting's discount uses. Rule `system`.
 */
export class DiscountUsesOfOrdersQuery extends UseCase<
  DiscountUsesOfOrdersInput,
  readonly OrderDiscountUse[],
  CreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.discount-uses-of-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DiscountUseDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DiscountUsesOfOrdersInput,
  ): Promise<Result<readonly OrderDiscountUse[], CreditReportFailure>> {
    return discountUsesOfOrders(this.deps, context, input);
  }
}
