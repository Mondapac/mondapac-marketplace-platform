import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReadAccountFees } from '../../application/use-cases/read-account-fees.use-case';

export const READ_ACCOUNT_FEES_JOB = 'payments.read-account-fees';

/**
 * `payments.read-account-fees`, twice a day and at worker start (worker role): lists Stripe's own
 * bills since the last run. The Market's system-actor context goes unchanged to the use case (rule
 * `system`). Logs counts only.
 */
export function readAccountFeesJob(read: ReadAccountFees): JobDefinition {
  const logger = new Logger('ReadAccountFeesJob');
  return {
    name: READ_ACCOUNT_FEES_JOB,
    every: Temporal.Duration.from({ hours: 12 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await read.execute(context, {});
      if (!result.ok) throw new Error(`${READ_ACCOUNT_FEES_JOB} refused: ${result.error.code}`);
      if (result.value.stored > 0) {
        logger.log({
          msg: READ_ACCOUNT_FEES_JOB,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          ...result.value,
        });
      }
    },
  };
}
