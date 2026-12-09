import type {
  JobContext,
  JobDefinition,
  PhotoJobProgress,
} from '../../../../platform/scheduler/job-registry';
import type { RunPhotoStudioJob } from '../../application/use-cases/run-photo-studio-job.use-case';
import { Temporal } from '@mondapac/shared-kernel';

/** The job's name. */
export const RUN_PHOTO_STUDIO_JOB = 'catalog.run-photo-studio-job';

/**
 * `catalog.run-photo-studio-job`: run by the photo worker (unit `photo-worker`), never by the
 * worker's scheduler. One job per run; `more` tells the photo worker's loop to run again at once.
 * A refusal throws, so the loop logs that Market's run as failed and goes on.
 */
export function runPhotoStudioJobJob(run: RunPhotoStudioJob): JobDefinition {
  return {
    name: RUN_PHOTO_STUDIO_JOB,
    // Unused by the photo worker's own loop; the scheduler skips this unit.
    every: Temporal.Duration.from({ seconds: 5 }),
    unit: 'photo-worker',
    async run(context: JobContext): Promise<PhotoJobProgress> {
      const result = await run.execute(context, {});
      if (!result.ok) throw new Error(`${RUN_PHOTO_STUDIO_JOB} refused: ${result.error.code}`);
      return { more: result.value.more };
    },
  };
}
