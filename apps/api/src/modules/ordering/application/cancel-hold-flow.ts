import { Logger } from '@nestjs/common';
import { ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AcceptanceRules } from '../domain/acceptance';
import {
  ACCEPTANCE_RULES_HOLD,
  AutomaticCancelsHeld,
  cancelsHeldDay,
  type CancelsHeldCause,
} from '../domain/events';
import type { OrderingDependencies } from './checkout-flow';

// The platform never cancels an order whose seller cannot answer it (ADR-0064): Accept, and Ready of
// a pickup, answer 503 while the Market's acceptance rules or the store's hours cannot be read, and
// the loss of such a cancel would be the seller's. The deadline jobs move the deadline instead and
// tell the admins, who must repair what cannot be read.

const logger = new Logger('OrderingCancelHold');

export interface BlockedOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
}

/** The sellers of these orders that cannot answer now; everyone while the rules cannot be read. */
export async function sellersBlockedFromAnswering(
  deps: Pick<OrderingDependencies, 'storeSchedules'>,
  context: CallContext,
  rules: AcceptanceRules | null,
  orders: readonly BlockedOrder[],
): Promise<ReadonlySet<Id<'Seller'>>> {
  const sellerIds = [...new Set(orders.map(({ sellerId }) => sellerId))];
  if (rules === null || sellerIds.length === 0) return new Set(sellerIds);
  return deps.storeSchedules.unreadableOf(context, sellerIds);
}

/** Moves the deadline of each order, one unit each, and tells the admins once a day. */
export async function holdBlockedOrders(
  deps: OrderingDependencies,
  context: CallContext,
  rules: AcceptanceRules | null,
  orders: readonly BlockedOrder[],
  hold: { readonly deadline: 'accept' | 'ready'; readonly until: Temporal.Instant },
): Promise<void> {
  const { market } = context;
  for (const { sellerOrderId } of orders) {
    await deps.unitOfWork.run<'saved' | 'stale', never>(market, async () =>
      ok(await deps.orders.postponeDeadline(market, sellerOrderId, hold.deadline, hold.until)),
    );
  }
  const sellerIds = [...new Set(orders.map(({ sellerId }) => sellerId))];
  if (rules === null) {
    const [sellerId] = sellerIds;
    if (sellerId !== undefined) {
      await alertHeld(deps, context, ACCEPTANCE_RULES_HOLD, sellerId, 'acceptance-rules');
    }
    return;
  }
  for (const sellerId of sellerIds) {
    await alertHeld(deps, context, sellerId, sellerId, 'store-hours');
  }
}

/** One alert a day per aggregate. A failure is logged: the orders are held either way. */
async function alertHeld(
  deps: OrderingDependencies,
  context: CallContext,
  aggregateId: Id,
  sellerId: Id<'Seller'>,
  cause: CancelsHeldCause,
): Promise<void> {
  const { market } = context;
  const now = deps.clock.now();
  const aggregateVersion = cancelsHeldDay(now);
  try {
    await deps.unitOfWork.run<true, never>(market, async () => {
      if (!(await deps.orders.cancelsHeldAlerted(market, aggregateId, aggregateVersion))) {
        await deps.outbox.append(context, [
          AutomaticCancelsHeld.record({
            aggregateId,
            aggregateVersion,
            occurredAt: now,
            payload: { sellerId, cause },
          }),
        ]);
      }
      return ok(true as const);
    });
  } catch (error: unknown) {
    logger.error({
      msg: 'ordering.cancels-held-alert-failed',
      sellerId,
      cause,
      marketId: market.marketId,
      correlationId: context.correlationId,
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
}
