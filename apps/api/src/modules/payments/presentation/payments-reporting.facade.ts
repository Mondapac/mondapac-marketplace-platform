import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OrderDisputeFactsQuery } from '../application/use-cases/order-dispute-facts.use-case';
import type { OrderFeeFactsQuery } from '../application/use-cases/order-fee-facts.use-case';
import type { PaymentsReportingFacade } from '../contracts/payments-reporting.facade';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class PaymentsReportingFacadeImplementation implements PaymentsReportingFacade {
  constructor(
    private readonly fees: OrderFeeFactsQuery,
    private readonly disputes: OrderDisputeFactsQuery,
  ) {}

  orderFeeFacts(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return this.fees.execute(context, request);
  }

  orderDisputeFacts(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return this.disputes.execute(context, request);
  }
}
