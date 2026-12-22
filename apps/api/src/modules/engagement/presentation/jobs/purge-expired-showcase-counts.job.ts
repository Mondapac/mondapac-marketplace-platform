import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeExpiredShowcaseCounts } from '../../application/use-cases/purge-expired-showcase-counts.use-case';

/** The job's name. */
export const PURGE_EXPIRED_SHOWCASE_COUNTS_JOB = 'engagement.purge-expired-showcase-counts';

/**
 * `engagement.purge-expired-showcase-counts`, daily: for each hosted Market, the scheduler passes the
 * Market's system-actor context unchanged to {@link PurgeExpiredShowcaseCounts} (rule `system`). A
 * refusal throws, so the scheduler logs that Market's run as failed and continues.
 */
export function purgeExpiredShowcaseCountsJob(purge: PurgeExpiredShowcaseCounts): JobDefinition {
  const logger = new Logger('PurgeExpiredShowcaseCountsJob');
  return {
    name: PURGE_EXPIRED_SHOWCASE_COUNTS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) {
        throw new Error(`${PURGE_EXPIRED_SHOWCASE_COUNTS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: PURGE_EXPIRED_SHOWCASE_COUNTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
