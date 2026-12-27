import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeAdviserLetters } from '../../application/use-cases/purge-adviser-letters.use-case';

/** The job's name. */
export const PURGE_ADVISER_LETTERS_JOB = 'tax.purge-adviser-letters';

/**
 * `tax.purge-adviser-letters`, every six hours: for each hosted Market, the scheduler's system-actor
 * context goes unchanged to `PurgeAdviserLetters` (rule `system`). Safe to run twice and concurrently.
 */
export function purgeAdviserLettersJob(purge: PurgeAdviserLetters): JobDefinition {
  const logger = new Logger('TaxPurgeAdviserLettersJob');
  return {
    name: PURGE_ADVISER_LETTERS_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context);
      if (!result.ok) throw new Error(`${PURGE_ADVISER_LETTERS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: PURGE_ADVISER_LETTERS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
