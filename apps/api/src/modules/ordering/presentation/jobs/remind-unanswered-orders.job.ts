import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RemindUnansweredOrders } from '../../application/use-cases/remind-unanswered-orders.use-case';

export const REMIND_UNANSWERED_ORDERS_JOB = 'ordering.remind-unanswered-orders';

/**
 * `ordering.remind-unanswered-orders`, every minute (seller accept flow, acceptance reminder): for
 * each hosted Market, the scheduler's system-actor context goes unchanged to
 * `RemindUnansweredOrders` (rule `system`), which writes one reminder event for every paid seller
 * order still waiting for its seller whose deadline is within the Market's reminder lead time.
 * Safe to run twice and concurrently: the guarded stamp lets one run remind an order, and an
 * order answered first is left alone.
 */
export function remindUnansweredOrdersJob(remind: RemindUnansweredOrders): JobDefinition {
  const logger = new Logger('RemindUnansweredOrdersJob');
  return {
    name: REMIND_UNANSWERED_ORDERS_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await remind.execute(context, {});
      if (!result.ok) throw new Error(`${REMIND_UNANSWERED_ORDERS_JOB} refused`);
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const problem of result.value.skipped) {
        logger.warn({ msg: 'ordering.acceptance-reminder.skipped', ...fields, ...problem });
      }
    },
  };
}
