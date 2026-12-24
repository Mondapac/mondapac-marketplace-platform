import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SeedBuyerClub } from '../../application/use-cases/seed-buyer-club.use-case';

/** The job's name. */
export const SEED_BUYER_CLUB_JOB = 'memberships.seed-buyer-club';

/**
 * `memberships.seed-buyer-club`: makes the buyer club of a hosted Market once, off, at worker start
 * (hourly after that it finds it and does nothing), through `SeedBuyerClub` (rule `system`).
 */
export function seedBuyerClubJob(seed: SeedBuyerClub): JobDefinition {
  return {
    name: SEED_BUYER_CLUB_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await seed.execute(context, {});
      if (!result.ok) throw new Error(`${SEED_BUYER_CLUB_JOB} refused: ${result.error.code}`);
    },
  };
}
