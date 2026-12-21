import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeDietReports } from '../../application/use-cases/purge-diet-reports.use-case';

/** The job's name (FE-20261220-diet-report-retention-erasure). */
export const PURGE_DIET_REPORTS_JOB = 'catalog.purge-diet-reports';

/**
 * `catalog.purge-diet-reports`: every 6 hours per hosted Market, through `PurgeDietReports` (rule
 * `system`): buyer reports of a mistake in food facts are deleted two years after they were made.
 * Idempotent. A refusal throws, so the scheduler logs that Market's run as failed and continues.
 */
export function purgeDietReportsJob(purge: PurgeDietReports): JobDefinition {
  const logger = new Logger('PurgeDietReportsJob');
  return {
    name: PURGE_DIET_REPORTS_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`${PURGE_DIET_REPORTS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: PURGE_DIET_REPORTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
