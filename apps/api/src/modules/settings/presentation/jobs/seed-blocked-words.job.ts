import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SeedBlockedWords } from '../../application/use-cases/seed-blocked-words.use-case';

/** The job's name (unified blocked words, phase 2). */
export const SEED_BLOCKED_WORDS_JOB = 'settings.seed-blocked-words';

/**
 * `settings.seed-blocked-words`: the starter categories and the Market file's starter words per
 * hosted Market, at worker start (`runAtStart`) and then daily, through `SeedBlockedWords` (rule
 * `system`). Logs counts only, never a word. A refusal throws, so the scheduler logs that Market's
 * run as failed and continues with the next.
 */
export function seedBlockedWordsJob(seed: SeedBlockedWords): JobDefinition {
  const logger = new Logger('SeedBlockedWordsJob');
  return {
    name: SEED_BLOCKED_WORDS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await seed.execute(context, {});
      if (!result.ok) throw new Error(`${SEED_BLOCKED_WORDS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: SEED_BLOCKED_WORDS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
