import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RemindUnfinishedApplications } from '../../application/use-cases/remind-unfinished-applications.use-case';

export const REMIND_UNFINISHED_APPLICATIONS_JOB = 'sellers.remind-unfinished-applications';

/** Every hour, for each hosted Market. Safe to run twice and at once. */
export function remindUnfinishedApplicationsJob(
  remind: RemindUnfinishedApplications,
): JobDefinition {
  const logger = new Logger('RemindUnfinishedApplicationsJob');
  return {
    name: REMIND_UNFINISHED_APPLICATIONS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await remind.execute(context);
      if (!result.ok) {
        throw new Error(`${REMIND_UNFINISHED_APPLICATIONS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: REMIND_UNFINISHED_APPLICATIONS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
