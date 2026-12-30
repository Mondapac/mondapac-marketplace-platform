import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import { MAX_RUN_MS } from '../../../../platform/scheduler/job-registry';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SeedStartingLanguages } from '../../application/use-cases/seed-starting-languages.use-case';

/** The job's name. */
export const SEED_STARTING_LANGUAGES_JOB = 'languages.seed-starting-languages';

/**
 * `languages.seed-starting-languages`: the languages of `config/language-seed`, per hosted Market, when a
 * worker starts and then every five minutes. It waits for the key sync of the release and for whatever else a
 * gate asks for (the names of the catalogue's seed, say), so the first runs may publish nothing. Once a
 * language is published, a run only fills the texts of pages that an admin published since. A refusal throws,
 * so the scheduler logs that Market's run as failed and goes on.
 */
export function seedStartingLanguagesJob(seed: SeedStartingLanguages): JobDefinition {
  const logger = new Logger('SeedStartingLanguagesJob');
  return {
    name: SEED_STARTING_LANGUAGES_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    runAtStart: true,
    maxRunMs: MAX_RUN_MS,
    async run(context: JobContext): Promise<void> {
      const result = await seed.execute(context, {});
      if (!result.ok)
        throw new Error(`${SEED_STARTING_LANGUAGES_JOB} refused: ${result.error.code}`);
      const { outcome, written, refused, published, unpublished } = result.value;
      // A settled Market has nothing to say every five minutes.
      if (outcome === 'done' && written + refused + published + unpublished === 0) return;
      if (outcome === 'none') return;
      logger.log({
        msg: SEED_STARTING_LANGUAGES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
