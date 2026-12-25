import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SyncTranslationKeys } from '../../application/use-cases/sync-translation-keys.use-case';

/** The job's name. */
export const SYNC_TRANSLATION_KEYS_JOB = 'languages.sync-translation-keys';

/**
 * `languages.sync-translation-keys`: the key sync of ADR-0057 decision 9, per hosted Market, when a
 * worker of a new release starts and then daily. It is a release step, not an API start-up task:
 * in short batches under the Market's database lock, and only a manifest whose release is newer than
 * the recorded one changes keys. A worker of an older release changes nothing, a second worker of the
 * same release shares the batches, and the daily run finishes a run that stopped half way and
 * repairs the facts the Translations list filters by. Every run ends by judging the live texts again with the claim words of the release
 * (`claim-rejudge-flow.ts`). A refusal throws, so the scheduler logs that Market's run as failed and goes on.
 */
export function syncTranslationKeysJob(sync: SyncTranslationKeys): JobDefinition {
  const logger = new Logger('SyncTranslationKeysJob');
  return {
    name: SYNC_TRANSLATION_KEYS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await sync.execute(context, {});
      if (!result.ok) throw new Error(`${SYNC_TRANSLATION_KEYS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: SYNC_TRANSLATION_KEYS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
