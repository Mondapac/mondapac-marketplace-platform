import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RunStorefrontPageSchedules } from '../../application/use-cases/run-page-schedules.use-case';

/** The job's name (page editor PR 4.1). */
export const RUN_PAGE_SCHEDULES_JOB = 'storefront.run-page-schedules';

/**
 * `storefront.run-page-schedules`: every minute per hosted Market, through
 * `RunStorefrontPageSchedules` (rule `system`). Each due schedule is taken in its own unit under
 * its page's row lock and its own, and only while it is still due, so a late run of itself or a
 * second worker does nothing twice. After a stop, the first run publishes what fell due meanwhile
 * (late, with an alert) and never one whose return time has passed.
 */
export function runPageSchedulesJob(run: RunStorefrontPageSchedules): JobDefinition {
  const logger = new Logger('RunPageSchedulesJob');
  return {
    name: RUN_PAGE_SCHEDULES_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 120_000,
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await run.execute(context, {});
      if (!result.ok) throw new Error(`${RUN_PAGE_SCHEDULES_JOB} refused`);
      logger.debug({
        msg: RUN_PAGE_SCHEDULES_JOB,
        ...result.value,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    },
  };
}
