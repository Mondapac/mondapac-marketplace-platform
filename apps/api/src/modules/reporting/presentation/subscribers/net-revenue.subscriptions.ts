import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { SellerOrderDisputeDecided } from '../../../commission-payouts';
import { LedgerMarked, OrderPaid, RefundSucceeded } from '../../../ordering';
import { DisputeChanged, FeeCharged } from '../../../payments';
import { CreditChanged } from '../../../promotions';
import { AdminCreditGiven, AdminCreditTakenBack, PointsCreditGiven } from '../../../wallet';
import type {
  RecordNetRevenue,
  RecordNetRevenueInput,
} from '../../application/use-cases/record-net-revenue.use-case';

type NetRevenueRequest = RecordNetRevenueInput['request'];

/** The subscriber names: also the `handler` of `reporting.inbox`. */
export const NET_REVENUE_SUBSCRIBERS = {
  paid: 'reporting.net-revenue-paid',
  ledgerMarked: 'reporting.net-revenue-ledger-marked',
  refunded: 'reporting.net-revenue-refunded',
  fee: 'reporting.net-revenue-fee',
  dispute: 'reporting.net-revenue-dispute',
  disputeDecided: 'reporting.net-revenue-dispute-decided',
  credit: 'reporting.net-revenue-credit',
  adminCredit: 'reporting.net-revenue-admin-credit',
  adminCreditTakenBack: 'reporting.net-revenue-admin-credit-taken-back',
  pointsCredit: 'reporting.net-revenue-points-credit',
} as const;

/**
 * Reporting's subscriptions for net revenue (net revenue, PR 2.2), apart from the other facts so that
 * one failing never holds another back. Entry adapters only: the ids of the event and the Market's
 * system-actor context go unchanged to `RecordNetRevenue`, which reads the whole order, or the
 * credit, again from its owners. A refusal throws, so the delivery of the event is retried and,
 * after its last attempt, dead-lettered with an alert.
 *
 * A ledger row and a delivery cost need no subscription here: their own workers add the order up
 * again in the unit that writes them. A card fee of zero has no event: the nightly check asks.
 */
export function netRevenueSubscriptions(record: RecordNetRevenue): RegisteredSubscription[] {
  const run = async (
    name: string,
    request: NetRevenueRequest,
    delivery: EventDelivery,
    context: SubscriberContext,
  ): Promise<void> => {
    const result = await record.execute(context, { delivery, request });
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  const names = NET_REVENUE_SUBSCRIBERS;
  return [
    subscription({
      name: names.paid,
      event: OrderPaid,
      handle: ({ payload }, delivery, context) =>
        run(names.paid, { orderId: payload.orderId }, delivery, context),
    }),
    subscription({
      name: names.ledgerMarked,
      event: LedgerMarked,
      handle: ({ payload }, delivery, context) =>
        run(names.ledgerMarked, { orderId: payload.orderId }, delivery, context),
    }),
    subscription({
      name: names.refunded,
      event: RefundSucceeded,
      handle: ({ payload }, delivery, context) =>
        run(names.refunded, { orderId: payload.orderId }, delivery, context),
    }),
    subscription({
      name: names.fee,
      event: FeeCharged,
      handle: ({ payload }, delivery, context) =>
        run(names.fee, { orderId: payload.orderId }, delivery, context),
    }),
    subscription({
      name: names.dispute,
      event: DisputeChanged,
      handle: ({ payload }, delivery, context) =>
        run(names.dispute, { orderId: payload.orderId }, delivery, context),
    }),
    subscription({
      name: names.disputeDecided,
      event: SellerOrderDisputeDecided,
      handle: ({ payload }, delivery, context) =>
        run(names.disputeDecided, { orderId: payload.orderId }, delivery, context),
    }),
    subscription({
      name: names.credit,
      event: CreditChanged,
      // A cashback belongs to its order; a referral reward stands on its own.
      handle: ({ payload }, delivery, context) =>
        run(
          names.credit,
          payload.orderId === null
            ? { source: 'promotions', creditId: payload.creditId }
            : { orderId: payload.orderId },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.adminCredit,
      event: AdminCreditGiven,
      handle: ({ payload }, delivery, context) =>
        run(names.adminCredit, { source: 'wallet', creditId: payload.creditId }, delivery, context),
    }),
    subscription({
      name: names.adminCreditTakenBack,
      event: AdminCreditTakenBack,
      handle: ({ payload }, delivery, context) =>
        run(
          names.adminCreditTakenBack,
          { source: 'wallet', creditId: payload.creditId },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.pointsCredit,
      event: PointsCreditGiven,
      handle: ({ payload }, delivery, context) =>
        run(
          names.pointsCredit,
          { source: 'wallet-points', creditId: payload.creditId },
          delivery,
          context,
        ),
    }),
  ];
}
