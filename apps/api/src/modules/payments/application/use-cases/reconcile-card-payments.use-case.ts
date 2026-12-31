import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { PaymentsDependencies } from '../payments-dependencies';
import { reconcileCardPayments, type CardPaymentsReconciled } from '../reconcile-card-payments';

/**
 * `payments.reconcile-card-payments`: settles the orders whose Stripe event never came. Rule `system`:
 * only the worker's job of the same name calls it.
 */
export class ReconcileCardPayments extends UseCase<
  Record<string, never>,
  CardPaymentsReconciled,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.reconcile-card-payments',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return reconcileCardPayments(this.deps, context);
  }
}
