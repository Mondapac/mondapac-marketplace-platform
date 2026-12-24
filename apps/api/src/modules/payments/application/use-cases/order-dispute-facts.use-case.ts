import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  OrderDisputeFacts,
  PaymentsReportFailure,
} from '../../contracts/payments-reporting.facade';
import { orderDisputeFacts } from '../reporting-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.order-dispute-facts`: the stored disputes of up to 100 orders, without a Stripe id, for
 * `reporting` (net revenue PR 1.3). Rule `system`.
 */
export class OrderDisputeFactsQuery extends UseCase<
  { readonly orderIds: readonly Id<'Order'>[] },
  readonly OrderDisputeFacts[],
  PaymentsReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.order-dispute-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return orderDisputeFacts(this.deps, context, request);
  }
}
