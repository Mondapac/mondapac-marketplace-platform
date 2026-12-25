import type { Id } from '@mondapac/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import { SellerOrderDisputeDecided } from '../../../commission-payouts';
import { OrderPaid, RefundSucceeded } from '../../../ordering';
import type { EarnOrderPoints } from '../../application/use-cases/earn-order-points.use-case';
import type { SettleOrderPoints } from '../../application/use-cases/settle-order-points.use-case';

export const PURCHASE_POINTS_SUBSCRIBERS = {
  paid: 'loyalty.earn-on-order-paid',
  refunded: 'loyalty.settle-on-refund',
  disputeDecided: 'loyalty.settle-on-dispute-decided',
} as const;

/**
 * The points of a purchase follow its events (marketing PR 6.1). An event only says "look at this
 * order again": the use case reads how it is now and writes nothing twice, so repeated events and
 * ones out of order are harmless and no inbox row is kept. A failure throws: the delivery is tried
 * again, and after its last attempt `loyalty.sweep-points` makes up for it. Imported only by
 * `LoyaltyOrderEventsModule`.
 */
export function purchasePointsSubscriptions(
  earn: EarnOrderPoints,
  settle: SettleOrderPoints,
): RegisteredSubscription[] {
  const names = PURCHASE_POINTS_SUBSCRIBERS;
  const settlePart = async (name: string, context: SubscriberContext, sellerOrderId: string) => {
    const result = await settle.execute(context, {
      sellerOrderId: sellerOrderId as Id<'SellerOrder'>,
    });
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  return [
    subscription({
      name: names.paid,
      event: OrderPaid,
      inbox: 'none',
      handle: async ({ payload }, _delivery, context) => {
        const result = await earn.execute(context, { orderId: payload.orderId as Id<'Order'> });
        if (!result.ok) throw new Error(`${names.paid} refused: ${result.error.code}`);
      },
    }),
    subscription({
      name: names.refunded,
      event: RefundSucceeded,
      inbox: 'none',
      handle: ({ payload }, _delivery, context) =>
        settlePart(names.refunded, context, payload.sellerOrderId),
    }),
    subscription({
      name: names.disputeDecided,
      event: SellerOrderDisputeDecided,
      inbox: 'none',
      handle: ({ payload }, _delivery, context) =>
        settlePart(names.disputeDecided, context, payload.sellerOrderId),
    }),
  ];
}
