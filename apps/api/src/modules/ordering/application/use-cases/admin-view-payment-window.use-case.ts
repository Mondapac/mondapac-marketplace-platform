import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_PAYMENT_WINDOW_VIEW } from '../../contracts/permissions';
import {
  viewPaymentWindow,
  type PaymentWindowDependencies,
  type PaymentWindowFailure,
  type PaymentWindowView,
} from '../payment-window-flow';

export type { PaymentWindowView };

/** The payment time limit of the Market's card orders (rule `permissions [ordering.payment-window.view]`). */
export class AdminViewPaymentWindow extends UseCase<
  Record<string, never>,
  PaymentWindowView,
  PaymentWindowFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-view-payment-window',
    rule: { kind: 'permissions', allOf: [ORDERING_PAYMENT_WINDOW_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentWindowDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewPaymentWindow(this.deps, context);
  }
}
