import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { FinishCreditOrders } from '../../application/use-cases/finish-credit-orders.use-case';

export const FINISH_CREDIT_ORDERS_JOB = 'ordering.finish-credit-orders';

/**
 * `ordering.finish-credit-orders`, every minute: for each hosted Market, the scheduler's system-actor
 * context goes unchanged to `FinishCreditOrders` (rule `system`). Safe to run twice and
 * concurrently: each order is claimed, and every step has its own key. It does not depend on the
 * credit switch: an order already placed is always finished.
 */
export function finishCreditOrdersJob(finish: FinishCreditOrders): JobDefinition {
  const logger = new Logger('FinishCreditOrdersJob');
  return {
    name: FINISH_CREDIT_ORDERS_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await finish.execute(context, {});
      if (!result.ok) throw new Error(`${FINISH_CREDIT_ORDERS_JOB} refused`);
      const { confirmed, voided, waiting } = result.value;
      if (confirmed + voided + waiting === 0) return;
      logger[waiting > 0 ? 'warn' : 'log']({
        msg: FINISH_CREDIT_ORDERS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        confirmed,
        voided,
        waiting,
      });
    },
  };
}
