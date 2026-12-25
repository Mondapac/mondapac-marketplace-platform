import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { BackfillNetRevenue } from '../../application/use-cases/backfill-net-revenue.use-case';

/** The job's name (also the name the backfill's logs carry). */
export const NET_REVENUE_BACKFILL_JOB = 'reporting.backfill-net-revenue';

/**
 * `reporting.backfill-net-revenue`, every five minutes and at worker start (worker role): writes the
 * next pages (at most 20, for at most a minute) of the net revenue history (net revenue, PR 2.2):
 * the credits first, then the orders once the sales, ledger and delivery cost backfills have ended.
 * After its end each tick only reads its progress rows. The Market's system-actor context goes
 * unchanged to the use case (rule `system`). Resumable and idempotent. A failed read or write, or a
 * refused fact, throws, so the scheduler logs that Market's run as failed. Logs counts only.
 */
export function backfillNetRevenueJob(backfill: BackfillNetRevenue): JobDefinition {
  const logger = new Logger('BackfillNetRevenueJob');
  return {
    name: NET_REVENUE_BACKFILL_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    maxRunMs: 180_000,
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await backfill.execute(context, {});
      if (!result.ok) {
        throw new Error(`${NET_REVENUE_BACKFILL_JOB} refused: ${result.error.code}`);
      }
      if (result.value.pages > 0) {
        logger.log({
          msg: NET_REVENUE_BACKFILL_JOB,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          ...result.value,
        });
      }
      if (result.value.failedFacts > 0) {
        throw new Error(
          `${NET_REVENUE_BACKFILL_JOB}: ${result.value.failedFacts} fact(s) not written`,
        );
      }
    },
  };
}
