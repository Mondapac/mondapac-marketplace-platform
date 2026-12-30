import { Logger } from '@nestjs/common';
import { ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { collectDeadlineOf } from '../domain/acceptance';
import type { SellerOrder } from '../domain/order';
import type { OrderingDependencies } from './checkout-flow';
import { awaitsHandover } from './pickup-flow';

const logger = new Logger('OrderingCollectDeadline');

/**
 * When the platform cancels each ready pickup part of one order that its buyer has not collected
 * (the Market's ready grace after the ready mark), by seller order id: what the shop, the buyer's
 * order page and the "ready for pickup" mail show. A part is absent when it is not waiting to be
 * collected, when the automatic cancel does not apply to it (paid before it was switched on) or it was
 * refunded in full, while refunds are off (the deadline job does nothing then) and when the rules or
 * the flag cannot be read: advisory, it never fails the caller. Call it outside a unit of work.
 */
export async function collectDeadlinesOf(
  deps: Pick<OrderingDependencies, 'unitOfWork' | 'orders' | 'policy'>,
  context: CallContext,
  orderId: Id<'Order'>,
  sellerOrders: readonly SellerOrder[],
): Promise<ReadonlyMap<Id<'SellerOrder'>, Temporal.Instant>> {
  const waiting = sellerOrders.filter(awaitsHandover);
  if (waiting.length === 0 || !deps.policy.refundsEnabled(context.market)) return new Map();
  try {
    // An order paid before the automatic cancel was switched on is never cancelled by it: it has
    // no deadline to show (the admin lists read the same flag).
    const facts = await deps.unitOfWork.run<
      Awaited<ReturnType<OrderingDependencies['orders']['partFactsOf']>>,
      never
    >(context.market, async () => ok(await deps.orders.partFactsOf(context.market, [orderId])), {
      readOnly: true,
    });
    if (!facts.ok) return new Map();
    const applies = waiting.filter((part) => {
      const fact = facts.value.get(part.id);
      return fact?.autoCancelApplies === true && !fact.refundedInFull;
    });
    if (applies.length === 0) return new Map();
    const rules = await deps.policy.acceptanceRules(context);
    if (rules === null) return new Map();
    return new Map(
      applies.flatMap((part) => {
        const deadline = collectDeadlineOf(part, rules.readyGraceHours);
        return deadline === null ? [] : [[part.id, deadline] as const];
      }),
    );
  } catch {
    logger.warn({
      msg: 'ordering.seller-order.collect-by-rules-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return new Map();
  }
}
