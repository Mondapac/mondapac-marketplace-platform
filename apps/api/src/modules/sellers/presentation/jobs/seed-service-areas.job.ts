import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SeedServiceAreas } from '../../application/use-cases/seed-service-areas.use-case';

/** The job's name. */
export const SEED_SERVICE_AREAS_JOB = 'sellers.seed-service-areas';

/**
 * `sellers.seed-service-areas` (ADR-0060 decision 1): fills a hosted Market's ServiceArea store
 * from configuration when it has no area, at worker start and then daily, through
 * `SeedServiceAreas` (rule `system`). Safe to run twice and concurrently. A refusal or an error
 * throws, so the scheduler logs that Market's run as failed and continues with the next.
 */
export function seedServiceAreasJob(seed: SeedServiceAreas): JobDefinition {
  return {
    name: SEED_SERVICE_AREAS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await seed.execute(context, {});
      if (!result.ok) throw new Error(`${SEED_SERVICE_AREAS_JOB} refused: ${result.error.code}`);
    },
  };
}
