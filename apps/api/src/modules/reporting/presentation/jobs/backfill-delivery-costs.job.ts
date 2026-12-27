import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { BackfillDeliveryCosts } from '../../application/use-cases/backfill-delivery-costs.use-case';

/** The job's name (also the name the backfill's logs carry). */
export const DELIVERY_COSTS_BACKFILL_JOB = 'reporting.backfill-delivery-costs';

/**
 * `reporting.backfill-delivery-costs`, every five minutes and at worker start (worker role): writes
 * the next pages (at most 20, for at most a minute) of the delivery cost history until it reaches
 * its window end (delivery cost report, PR 1.3), and of the courier invoices' tax; then each tick only reads its progress row. The
 * Market's system-actor context goes unchanged to the use case (rule `system`). Resumable and
 * idempotent. A failed read or write, or a refused delivery, throws, so the scheduler logs that
 * Market's run as failed. Logs counts only.
 */
export function backfillDeliveryCostsJob(backfill: BackfillDeliveryCosts): JobDefinition {
  const logger = new Logger('BackfillDeliveryCostsJob');
  return {
    name: DELIVERY_COSTS_BACKFILL_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    maxRunMs: 180_000,
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await backfill.execute(context, {});
      if (!result.ok) {
        throw new Error(`${DELIVERY_COSTS_BACKFILL_JOB} refused: ${result.error.code}`);
      }
      if (result.value.pages > 0) {
        logger.log({
          msg: DELIVERY_COSTS_BACKFILL_JOB,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          ...result.value,
        });
      }
      if (result.value.failedFacts > 0) {
        throw new Error(
          `${DELIVERY_COSTS_BACKFILL_JOB}: ${result.value.failedFacts} fact(s) not written`,
        );
      }
    },
  };
}
