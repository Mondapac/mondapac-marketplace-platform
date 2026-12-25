import { Temporal } from '@mondapac/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { FinishRedemptions } from '../../application/use-cases/finish-redemptions.use-case';

export const FINISH_REDEMPTIONS_JOB = 'loyalty.finish-redemptions';

/**
 * Every minute, per hosted Market, what stopped half-way when points were turned into a reward is
 * tried again (marketing PR 6.3). A run with items that failed fails, after all the others are done.
 */
export const redemptionJobs = (finish: FinishRedemptions): JobDefinition[] => [
  {
    name: FINISH_REDEMPTIONS_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 120_000,
    async run(context) {
      const result = await finish.execute(context, {});
      if (!result.ok) throw new Error(`${FINISH_REDEMPTIONS_JOB} refused: ${result.error.code}`);
      if (result.value.failed > 0) {
        throw new Error(`${FINISH_REDEMPTIONS_JOB}: ${result.value.failed} failed`);
      }
    },
  },
];
