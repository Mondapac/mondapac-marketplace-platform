import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { FillOperatingPostcodes } from '../../application/use-cases/fill-operating-postcodes.use-case';

/** The job's name. */
export const FILL_OPERATING_POSTCODES_JOB = 'sellers.fill-operating-postcodes';

/**
 * `sellers.fill-operating-postcodes` (ADR-0060 decision 7): stores the clear operating postcode of
 * a hosted Market's seller files saved before phase 4, at worker start and then daily, through
 * `FillOperatingPostcodes` (rule `system`). Safe to run twice and concurrently. A refusal or an
 * error throws, so the scheduler logs that Market's run as failed and continues with the next.
 */
export function fillOperatingPostcodesJob(fill: FillOperatingPostcodes): JobDefinition {
  return {
    name: FILL_OPERATING_POSTCODES_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await fill.execute(context, {});
      if (!result.ok) {
        throw new Error(`${FILL_OPERATING_POSTCODES_JOB} refused: ${result.error.code}`);
      }
    },
  };
}
