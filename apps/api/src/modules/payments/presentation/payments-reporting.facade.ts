import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AccountFeeTotalQuery } from '../application/use-cases/account-fee-total.use-case';
import type { OrderDisputeFactsQuery } from '../application/use-cases/order-dispute-facts.use-case';
import type { OrderFeeFactsQuery } from '../application/use-cases/order-fee-facts.use-case';
import type { PaymentsReportingFacade } from '../contracts/payments-reporting.facade';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class PaymentsReportingFacadeImplementation implements PaymentsReportingFacade {
  constructor(
    private readonly fees: OrderFeeFactsQuery,
    private readonly disputes: OrderDisputeFactsQuery,
    private readonly accountFees: AccountFeeTotalQuery,
  ) {}

  orderFeeFacts(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return this.fees.execute(context, request);
  }

  orderDisputeFacts(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return this.disputes.execute(context, request);
  }

  accountFeeTotal(
    context: CallContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    return this.accountFees.execute(context, window);
  }
}
