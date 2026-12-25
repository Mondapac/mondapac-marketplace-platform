import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CreditReportFailure,
  DiscountedOrdersPage,
} from '../../contracts/promotions-reporting.facade';
import {
  discountedOrders,
  type DiscountUseDependencies,
  type DiscountedOrdersInput,
} from '../discount-use-flow';

/**
 * `promotions.discounted-orders` (marketing plan PR 0.8): the orders with a discount that were paid
 * in a window, or cancelled in it after their payment, a page at a time, for reporting's discount
 * uses. Rule `system`.
 */
export class DiscountedOrdersQuery extends UseCase<
  DiscountedOrdersInput,
  DiscountedOrdersPage,
  CreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.discounted-orders',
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
    input: DiscountedOrdersInput,
  ): Promise<Result<DiscountedOrdersPage, CreditReportFailure>> {
    return discountedOrders(this.deps, context, input);
  }
}
