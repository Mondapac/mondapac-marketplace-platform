import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AccountComparisonFailure,
  AccountComparisonRequest,
  ComparablePayments,
} from '../../contracts';
import { comparablePayments } from '../account-comparison-flow';
import type { OrderingDependencies } from '../checkout-flow';

/**
 * `ordering.comparable-payments`: the PaymentIntents of an order and of another account's paid orders,
 * for payments' card comparison (R16). Rule `system`. Stripe ids only.
 */
export class ComparablePaymentsQuery extends UseCase<
  AccountComparisonRequest,
  ComparablePayments,
  AccountComparisonFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.comparable-payments',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AccountComparisonRequest) {
    return comparablePayments(this.deps, context, input);
  }
}
