import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeAbandonedApplications } from '../../application/use-cases/purge-abandoned-applications.use-case';

/** The job's name (sellers design 8.4). */
export const PURGE_ABANDONED_FILES_JOB = 'sellers.purge-abandoned-files';

/**
 * `sellers.purge-abandoned-files`, every six hours: for each hosted Market, the scheduler's
 * system-actor context goes unchanged to `PurgeAbandonedApplications` (rule `system`), which deletes
 * nothing in a Market without a retention period. Safe to run twice and at once: the second claim of a
 * file changes no row.
 */
export function purgeAbandonedFilesJob(purge: PurgeAbandonedApplications): JobDefinition {
  const logger = new Logger('SellersPurgeAbandonedFilesJob');
  return {
    name: PURGE_ABANDONED_FILES_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context);
      if (!result.ok) throw new Error(`${PURGE_ABANDONED_FILES_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: PURGE_ABANDONED_FILES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
