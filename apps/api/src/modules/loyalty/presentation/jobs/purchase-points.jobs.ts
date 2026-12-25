import { Temporal } from '@mondapac/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SettleDuePoints } from '../../application/use-cases/settle-due-points.use-case';
import type { SweepPoints } from '../../application/use-cases/sweep-points.use-case';

export const SETTLE_DUE_POINTS_JOB = 'loyalty.settle-due-points';
export const SWEEP_POINTS_JOB = 'loyalty.sweep-points';

/**
 * The jobs of the points of a purchase, per hosted Market (marketing PR 6.1): every 15 minutes the
 * points whose refund window ended become final, and every six hours lost events are made up for. A
 * run with items that failed fails, after all the others are done.
 */
export function purchasePointsJobs(settle: SettleDuePoints, sweep: SweepPoints): JobDefinition[] {
  const job = (
    name: string,
    every: Temporal.DurationLike,
    useCase: SettleDuePoints | SweepPoints,
  ): JobDefinition => ({
    name,
    every: Temporal.Duration.from(every),
    maxRunMs: 120_000,
    async run(context) {
      const result = await useCase.execute(context, {});
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
      if (result.value.failed > 0) throw new Error(`${name}: ${result.value.failed} failed`);
    },
  });
  return [
    job(SETTLE_DUE_POINTS_JOB, { minutes: 15 }, settle),
    job(SWEEP_POINTS_JOB, { hours: 6 }, sweep),
  ];
}
