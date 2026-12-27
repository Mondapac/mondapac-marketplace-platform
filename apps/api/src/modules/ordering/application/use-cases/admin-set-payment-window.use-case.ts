import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_PAYMENT_WINDOW_MANAGE } from '../../contracts/permissions';
import {
  setPaymentWindow,
  type PaymentWindowDependencies,
  type PaymentWindowFailure,
  type PaymentWindowInput,
  type PaymentWindowView,
} from '../payment-window-flow';

/**
 * Sets how long the Market's new card orders wait for their payment (rule `permissions
 * [ordering.payment-window.manage]`, a protected key) after a two-step code for this change.
 */
export class AdminSetPaymentWindow extends UseCase<
  PaymentWindowInput,
  PaymentWindowView,
  PaymentWindowFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-set-payment-window',
    rule: { kind: 'permissions', allOf: [ORDERING_PAYMENT_WINDOW_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentWindowDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: PaymentWindowInput) {
    return setPaymentWindow(this.deps, context, input);
  }
}
