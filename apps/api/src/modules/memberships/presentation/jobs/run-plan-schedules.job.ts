import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RunPlanSchedules } from '../../application/use-cases/run-plan-schedules.use-case';

/** The job's name. */
export const RUN_PLAN_SCHEDULES_JOB = 'memberships.run-plan-schedules';

/**
 * `memberships.run-plan-schedules`: every minute per hosted Market, starts and ends the scheduled
 * versions of plans through `RunPlanSchedules` (rule `system`). A schedule that could not be carried
 * out makes the run fail, after the others are done, and is tried again.
 */
export function runPlanSchedulesJob(schedules: RunPlanSchedules): JobDefinition {
  return {
    name: RUN_PLAN_SCHEDULES_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 60_000,
    async run(context: JobContext): Promise<void> {
      const result = await schedules.execute(context, {});
      if (!result.ok) throw new Error(`${RUN_PLAN_SCHEDULES_JOB} refused: ${result.error.code}`);
      if (result.value.failed > 0) {
        throw new Error(`${RUN_PLAN_SCHEDULES_JOB}: ${result.value.failed} schedules failed`);
      }
    },
  };
}
