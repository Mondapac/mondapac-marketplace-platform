import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ExpireUnansweredOrders } from '../../application/use-cases/expire-unanswered-orders.use-case';

export const EXPIRE_UNANSWERED_ORDERS_JOB = 'ordering.expire-unanswered-orders';

/**
 * `ordering.expire-unanswered-orders`, every minute (seller accept flow, phase 2): for each hosted
 * Market, the scheduler's system-actor context goes unchanged to `ExpireUnansweredOrders` (rule
 * `system`), which cancels and refunds in full every paid seller order whose seller did not accept
 * or reject it by its deadline. Safe to run twice and concurrently: the guarded stamp lets one
 * cancellation of a seller order through, and an acceptance that commits first wins. Cancels
 * nothing while the Market's `tax.refundCredit.enabled` is off, and warns while orders are due.
 */
export function expireUnansweredOrdersJob(expire: ExpireUnansweredOrders): JobDefinition {
  const logger = new Logger('ExpireUnansweredOrdersJob');
  return {
    name: EXPIRE_UNANSWERED_ORDERS_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await expire.execute(context, {});
      if (!result.ok) throw new Error(`${EXPIRE_UNANSWERED_ORDERS_JOB} refused`);
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const problem of result.value.skipped) {
        logger.warn({ msg: 'ordering.acceptance-expiry.skipped', ...fields, ...problem });
      }
      // Refunds switched off with orders past their deadline: they wait, and say so every run
      // (BUG-F02: a worker started with the switch off cancelled nothing, silently).
      const held = result.value.heldRefundsOff ?? 0;
      if (held > 0) {
        logger.warn({ msg: 'ordering.acceptance-expiry.refunds-off', ...fields, held });
      }
      // Orders whose seller cannot answer: nothing is cancelled and the admins get an alert.
      const unreadable = result.value.heldUnreadable ?? 0;
      if (unreadable > 0) {
        logger.warn({ msg: 'ordering.acceptance-expiry.unreadable', ...fields, held: unreadable });
      }
      const { expired, answered } = result.value;
      if (expired > 0 || answered > 0) {
        logger.log({ msg: EXPIRE_UNANSWERED_ORDERS_JOB, ...fields, expired, answered });
      }
    },
  };
}
