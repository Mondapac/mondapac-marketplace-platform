import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  OrderFeeFacts,
  PaymentsReportFailure,
} from '../../contracts/payments-reporting.facade';
import { orderFeeFacts } from '../reporting-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.order-fee-facts`: the stored Stripe fees of up to 100 orders and whether they are
 * complete, for `reporting` (net revenue PR 1.3). Rule `system`.
 */
export class OrderFeeFactsQuery extends UseCase<
  { readonly orderIds: readonly Id<'Order'>[] },
  readonly OrderFeeFacts[],
  PaymentsReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.order-fee-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return orderFeeFacts(this.deps, context, request);
  }
}
