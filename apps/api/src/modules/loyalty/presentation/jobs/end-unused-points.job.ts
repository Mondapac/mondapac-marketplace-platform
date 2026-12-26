import { Temporal } from '@mondapac/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { EndUnusedPoints } from '../../application/use-cases/end-unused-points.use-case';

export const END_UNUSED_POINTS_JOB = 'loyalty.end-unused-points';

/**
 * Every hour, per hosted Market: unused points end at the start of a day there, and their end is known
 * some 30 days before (marketing PR 6.7). A run with items that failed fails, after all the others are
 * done.
 */
export const endUnusedPointsJob = (end: EndUnusedPoints): JobDefinition => ({
  name: END_UNUSED_POINTS_JOB,
  every: Temporal.Duration.from({ hours: 1 }),
  maxRunMs: 120_000,
  async run(context) {
    const result = await end.execute(context, {});
    if (!result.ok) throw new Error(`${END_UNUSED_POINTS_JOB} refused: ${result.error.code}`);
    if (result.value.failed > 0) {
      throw new Error(`${END_UNUSED_POINTS_JOB}: ${result.value.failed} failed`);
    }
  },
});
