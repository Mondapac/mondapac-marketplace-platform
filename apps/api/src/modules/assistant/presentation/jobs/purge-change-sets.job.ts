import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeChangeSets } from '../../application/use-cases/purge-change-sets.use-case';

/** The job's name. */
export const PURGE_CHANGE_SETS_JOB = 'assistant.purge-change-sets';

/**
 * `assistant.purge-change-sets`, hourly: deletes the Market's change sets an hour after they
 * expired, with their rows (seller assistant design section 12). The Market's system-actor context
 * goes unchanged to the use case (rule `system`).
 */
export function purgeChangeSetsJob(purge: PurgeChangeSets): JobDefinition {
  return {
    name: PURGE_CHANGE_SETS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`${PURGE_CHANGE_SETS_JOB} refused`);
    },
  };
}
