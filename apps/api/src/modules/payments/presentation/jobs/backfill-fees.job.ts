import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { BackfillFees } from '../../application/use-cases/backfill-fees.use-case';

export const BACKFILL_FEES_JOB = 'payments.backfill-fees';

/**
 * `payments.backfill-fees`, every five minutes and at worker start (worker role): queues the next
 * pages of past captured payments until the history is done, then one short pass a day; between
 * passes a tick only reads its progress row. It never calls Stripe. The Market's system-actor
 * context goes unchanged to the use case (rule `system`). Logs counts only.
 */
export function backfillFeesJob(backfill: BackfillFees): JobDefinition {
  const logger = new Logger('BackfillFeesJob');
  return {
    name: BACKFILL_FEES_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await backfill.execute(context, {});
      if (!result.ok) throw new Error(`${BACKFILL_FEES_JOB} refused: ${result.error.code}`);
      if (result.value.pages > 0) {
        logger.log({
          msg: BACKFILL_FEES_JOB,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          ...result.value,
        });
      }
    },
  };
}
