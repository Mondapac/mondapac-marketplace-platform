import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  MAX_PAYMENT_REPORT_ORDERS,
  type OrderDisputeFacts,
  type OrderFeeFacts,
  type PaymentsReportFailure,
} from '../contracts/payments-reporting.facade';
import { isClosed, isInquiry } from '../domain/dispute';
import { orderFeeStateOf } from '../domain/fee-charge';
import type { PaymentsDependencies } from './payments-dependencies';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The ids asked for, each once; null when the request is malformed or too large. */
function checkedIds(orderIds: unknown): string[] | null {
  if (!Array.isArray(orderIds) || orderIds.length > MAX_PAYMENT_REPORT_ORDERS) return null;
  const ids = orderIds as unknown[];
  if (!ids.every((id): id is string => typeof id === 'string' && UUID.test(id))) return null;
  return [...new Set(ids)];
}

type Dependencies = Pick<PaymentsDependencies, 'unitOfWork' | 'fees' | 'disputes'>;

/** Every order asked for, with its fees; one that payments does not know is `waiting`. */
export async function orderFeeFacts(
  deps: Dependencies,
  context: CallContext,
  request: { readonly orderIds: readonly Id<'Order'>[] },
): Promise<Result<readonly OrderFeeFacts[], PaymentsReportFailure>> {
  const { market } = context;
  const orderIds = checkedIds(request?.orderIds);
  if (orderIds === null) return err({ code: 'validation.failed' });
  return deps.unitOfWork.run<readonly OrderFeeFacts[], PaymentsReportFailure>(
    market,
    async () => {
      // The states first: a fee stored between the reads is then only extra, never missing.
      const reads = await deps.fees.readsOfOrders(market, orderIds);
      const disputes = await deps.disputes.findByOrders(market, orderIds);
      const charges = await deps.fees.chargesOfOrders(market, orderIds);
      const stateOf = new Map(reads.map((read) => [`${read.kind}/${read.subjectId}`, read.state]));
      return ok(
        orderIds.map((orderId) => ({
          orderId: orderId as Id<'Order'>,
          state: orderFeeStateOf(
            stateOf.get(`payment-processing/${orderId}`) ?? null,
            disputes
              .filter((row) => row.orderId === orderId && row.fundsWithdrawn)
              .map((row) => stateOf.get(`dispute/${row.id}`) ?? null),
          ),
          charges: charges
            .filter((charge) => charge.orderId === orderId)
            .map((charge) => ({
              feeChargeId: charge.id as Id<'FeeCharge'>,
              kind: charge.kind,
              disputeId: charge.disputeId as Id<'Dispute'> | null,
              amount: charge.amountMinor,
              tax: charge.taxMinor,
              currency: charge.currency,
              chargedAt: charge.chargedAt,
            })),
        })),
      );
    },
    { readOnly: true },
  );
}

/** The stored disputes of the orders asked for, oldest first. */
export async function orderDisputeFacts(
  deps: Dependencies,
  context: CallContext,
  request: { readonly orderIds: readonly Id<'Order'>[] },
): Promise<Result<readonly OrderDisputeFacts[], PaymentsReportFailure>> {
  const { market } = context;
  const orderIds = checkedIds(request?.orderIds);
  if (orderIds === null) return err({ code: 'validation.failed' });
  return deps.unitOfWork.run<readonly OrderDisputeFacts[], PaymentsReportFailure>(
    market,
    async () => {
      const disputes = await deps.disputes.findByOrders(market, orderIds);
      const reads = await deps.fees.readsOfOrders(market, orderIds);
      const paymentOf = new Map(
        reads
          .filter((read) => read.kind === 'payment-processing')
          .map((read) => [read.orderId, read.providerRef]),
      );
      return ok(
        disputes.map((row) => ({
          disputeId: row.id as Id<'Dispute'>,
          orderId: row.orderId as Id<'Order'>,
          amount: row.amountMinor,
          currency: row.currency,
          inquiry: isInquiry(row.status),
          closed: isClosed(row.status),
          fundsWithdrawn: row.fundsWithdrawn,
          fundsReinstated: row.fundsReinstated,
          outcome: row.outcome,
          ofOrderPayment: paymentOf.get(row.orderId) === row.paymentIntentRef,
        })),
      );
    },
    { readOnly: true },
  );
}
