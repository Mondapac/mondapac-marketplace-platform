import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SeedSellerPlans } from '../../application/use-cases/seed-seller-plans.use-case';

/** The job's name. */
export const SEED_SELLER_PLANS_JOB = 'memberships.seed-seller-plans';

/**
 * `memberships.seed-seller-plans` (ADR-0063 decision 6): moves a hosted Market's seller plans to the
 * plan builder at worker start, then hourly publishes what a release without plan versions wrote
 * since, through `SeedSellerPlans` (rule `system`). Safe to run twice and concurrently. A refusal
 * or an error throws, so the scheduler logs that Market's run as failed and goes on.
 */
export function seedSellerPlansJob(seed: SeedSellerPlans): JobDefinition {
  return {
    name: SEED_SELLER_PLANS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await seed.execute(context, {});
      if (!result.ok) throw new Error(`${SEED_SELLER_PLANS_JOB} refused: ${result.error.code}`);
    },
  };
}
