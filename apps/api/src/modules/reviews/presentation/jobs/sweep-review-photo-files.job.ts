import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SweepReviewPhotoFiles } from '../../application/use-cases/sweep-review-photo-files.use-case';

export const SWEEP_REVIEW_PHOTO_FILES_JOB = 'reviews.sweep-photo-files';

/**
 * `reviews.sweep-photo-files`, every 15 minutes (reviews v2 phase 6): for each hosted Market, the
 * scheduler's system-actor context goes unchanged to `SweepReviewPhotoFiles` (rule `system`). It
 * deletes the files of the photos that left (author, account deletion, moderator, removed review),
 * then their rows, in batches. A leaving photo is never served, so the sweep only bounds how long
 * its files stay in storage. Safe to run twice and concurrently: a file deleted twice is no error,
 * and a row is deleted only once.
 */
export function sweepReviewPhotoFilesJob(sweep: SweepReviewPhotoFiles): JobDefinition {
  const logger = new Logger('SweepReviewPhotoFilesJob');
  return {
    name: SWEEP_REVIEW_PHOTO_FILES_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    async run(context: JobContext): Promise<void> {
      const result = await sweep.execute(context, {});
      if (!result.ok) {
        throw new Error(`${SWEEP_REVIEW_PHOTO_FILES_JOB} refused: ${result.error.code}`);
      }
      if (result.value.deleted > 0 || result.value.failed > 0) {
        logger.log({
          msg: SWEEP_REVIEW_PHOTO_FILES_JOB,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          deleted: result.value.deleted,
          failed: result.value.failed,
        });
      }
    },
  };
}
