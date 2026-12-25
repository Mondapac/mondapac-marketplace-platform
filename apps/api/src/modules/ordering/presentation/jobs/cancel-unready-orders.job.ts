import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { CancelUnreadyOrders } from '../../application/use-cases/cancel-unready-orders.use-case';

export const CANCEL_UNREADY_ORDERS_JOB = 'ordering.cancel-unready-orders';

/**
 * `ordering.cancel-unready-orders`, every 5 minutes (seller accept flow, phase 2; owner decision
 * Q4): for each hosted Market, the scheduler's system-actor context goes unchanged to
 * `CancelUnreadyOrders` (rule `system`), which cancels and refunds in full every accepted seller
 * order still not ready the Market's grace hours past its ready-by promise. Safe to run twice and
 * concurrently: the guarded stamp lets one cancellation through, and a ready mark that commits
 * first wins. Does nothing while the Market's `tax.refundCredit.enabled` is off.
 */
export function cancelUnreadyOrdersJob(cancel: CancelUnreadyOrders): JobDefinition {
  const logger = new Logger('CancelUnreadyOrdersJob');
  return {
    name: CANCEL_UNREADY_ORDERS_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    async run(context: JobContext): Promise<void> {
      const result = await cancel.execute(context, {});
      if (!result.ok) throw new Error(`${CANCEL_UNREADY_ORDERS_JOB} refused`);
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const problem of result.value.skipped) {
        logger.warn({ msg: 'ordering.ready-deadline.skipped', ...fields, ...problem });
      }
      // Orders whose seller cannot answer: nothing is cancelled and the admins get an alert.
      const unreadable = result.value.heldUnreadable ?? 0;
      if (unreadable > 0) {
        logger.warn({ msg: 'ordering.ready-deadline.unreadable', ...fields, held: unreadable });
      }
      const { expired, answered } = result.value;
      if (expired > 0 || answered > 0) {
        logger.log({ msg: CANCEL_UNREADY_ORDERS_JOB, ...fields, cancelled: expired, answered });
      }
    },
  };
}
