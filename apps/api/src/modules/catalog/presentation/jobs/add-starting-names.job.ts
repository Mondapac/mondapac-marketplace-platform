import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { AddStartingNames } from '../../application/use-cases/add-starting-names.use-case';

export const ADD_STARTING_NAMES_JOB = 'catalog.add-starting-names';

/**
 * `catalog.add-starting-names`: gives the seeded categories, attributes and values their names in the
 * Market's starting languages, through `AddStartingNames` (rule `system`), at worker start and every
 * five minutes. So often because it waits for others on a new installation: the catalog seed, the
 * languages, and the words of the certificates, without which no text of a language can be checked.
 * A run with nothing to add only reads. While the check cannot answer, a run says so and ends well:
 * waiting for it is normal.
 */
export function addStartingNamesJob(add: AddStartingNames): JobDefinition {
  const logger = new Logger('AddStartingNamesJob');
  return {
    name: ADD_STARTING_NAMES_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await add.execute(context, {});
      const about = {
        msg: ADD_STARTING_NAMES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      };
      if (!result.ok) {
        if (result.error.code !== 'seed.claim-text-unavailable') {
          throw new Error(`${ADD_STARTING_NAMES_JOB} refused: ${result.error.code}`);
        }
        logger.warn({ ...about, code: result.error.code });
        return;
      }
      if (Object.values(result.value).some((count) => count > 0)) {
        logger.log({ ...about, ...result.value });
      }
    },
  };
}
