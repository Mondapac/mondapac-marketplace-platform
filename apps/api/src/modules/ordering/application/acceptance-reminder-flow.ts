import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import { SELLER_ORDER_EVENT_VERSION, SellerOrderAcceptanceDueSoon } from '../domain/events';
import type { OrderingDependencies } from './checkout-flow';
import { EXPIRE_BATCH } from './part-cancel-flow';

const logger = new Logger('OrderingAcceptanceReminder');

/** What one run of the reminder job did, for its log line. */
export interface AcceptanceReminders {
  /** Seller orders reminded (stamped, with their event written). */
  readonly reminded: number;
  /** Seller orders answered, expired or reminded by another run between the read and the stamp. */
  readonly skippedAnswered: number;
  /** Seller orders left for the next run, with why (an event the outbox refused). */
  readonly skipped: readonly { readonly sellerOrderId: string; readonly code: string }[];
}

/**
 * The reminder job's side (`ordering.remind-unanswered-orders`, every minute; seller accept flow,
 * acceptance reminder, owner request of 30 Nov 2026): every paid seller order still waiting for its
 * seller's answer whose deadline is within the Market's reminder lead time (Settings > Order
 * acceptance, 0 = off) gets one reminder, never after the deadline and never twice. One unit each:
 * the guarded stamp of `accept_reminded_at` and the event
 * `ordering.seller-order-acceptance-due-soon.v1` commit together, so a run that dies in between
 * leaves the order for the next run, and two runs at once remind it once. An answer (accept,
 * reject, expiry) that commits first wins under the row lock. Acceptance settings that cannot be
 * read, or a lead time of 0: does nothing this run. The clock is the injected one.
 */
export async function remindUnansweredSellerOrders(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<AcceptanceReminders, never>> {
  const none: AcceptanceReminders = { reminded: 0, skippedAnswered: 0, skipped: [] };
  const rules = await deps.policy.acceptanceRules(context);
  if (rules === null || rules.reminderMinutes <= 0) return ok(none);
  const { market } = context;
  const due = await deps.unitOfWork.run<
    Awaited<ReturnType<typeof deps.orders.findAcceptanceDueSoon>>,
    never
  >(
    market,
    async () =>
      ok(
        await deps.orders.findAcceptanceDueSoon(
          market,
          deps.clock.now(),
          rules.reminderMinutes,
          EXPIRE_BATCH,
        ),
      ),
    { readOnly: true },
  );
  if (!due.ok) return ok(none);
  let reminded = 0;
  let skippedAnswered = 0;
  const skipped: { sellerOrderId: string; code: string }[] = [];
  for (const entry of due.value) {
    const now = deps.clock.now();
    const done = await deps.unitOfWork.run<'reminded' | 'answered', { readonly code: string }>(
      market,
      async () => {
        if ((await deps.orders.markAcceptReminded(market, entry.sellerOrderId, now)) !== 'saved') {
          return ok('answered' as const);
        }
        try {
          await deps.outbox.append(context, [
            SellerOrderAcceptanceDueSoon.record({
              aggregateId: entry.sellerOrderId,
              aggregateVersion: SELLER_ORDER_EVENT_VERSION.acceptanceDueSoon,
              occurredAt: now,
              payload: {
                orderId: entry.orderId,
                sellerOrderId: entry.sellerOrderId,
                sellerId: entry.sellerId,
              },
            }),
          ]);
        } catch (error) {
          // A refused event rolls the stamp back: the order is tried again next run.
          if (error instanceof OutboxWriteRefusedError) {
            return err({ code: 'ordering.reminder-event-refused' });
          }
          throw error;
        }
        return ok('reminded' as const);
      },
    );
    if (done.ok && done.value === 'reminded') reminded += 1;
    else if (done.ok) skippedAnswered += 1;
    else skipped.push({ sellerOrderId: entry.sellerOrderId, code: done.error.code });
  }
  logger.log({
    msg: 'ordering.acceptance-reminders',
    marketId: market.marketId,
    correlationId: context.correlationId,
    reminded,
    skippedAnswered,
  });
  return ok({ reminded, skippedAnswered, skipped });
}
