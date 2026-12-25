import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendNoProductReminders } from '../../application/use-cases/send-no-product-reminders.use-case';

/** The job's name. */
export const SELLER_FIRST_DAYS_JOB = 'notifications.seller-first-days';

/**
 * `notifications.seller-first-days`, every hour: for each hosted Market, the scheduler passes the
 * Market's system-actor context unchanged to {@link SendNoProductReminders} (rule `system`). A
 * refusal throws, so the scheduler logs that Market's run as failed and continues. Only counts
 * reach the log.
 */
export function sellerFirstDaysJob(send: SendNoProductReminders): JobDefinition {
  const logger = new Logger('SellerFirstDaysJob');
  return {
    name: SELLER_FIRST_DAYS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) throw new Error(`${SELLER_FIRST_DAYS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: SELLER_FIRST_DAYS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value.outcomes,
        purged: result.value.purged,
      });
    },
  };
}
