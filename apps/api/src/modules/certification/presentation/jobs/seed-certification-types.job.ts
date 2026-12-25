import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SeedCertificationIssuers } from '../../application/use-cases/seed-certification-issuers.use-case';
import type { SeedCertificationTypes } from '../../application/use-cases/seed-certification-types.use-case';

/** The job's name (certification design 5.2). */
export const SEED_CERTIFICATION_TYPES_JOB = 'certification.seed-certification-types';

/**
 * `certification.seed-certification-types` (design 5.2): the seed routine per hosted Market, at
 * worker start and then daily, through `SeedCertificationTypes` (rule `system`). It only creates
 * what is missing, so it is safe to run twice or concurrently. The Market's starting issuers follow
 * through `SeedCertificationIssuers`, in the same run because they need the types; they run even
 * when the types were refused. A refusal throws after both, so the scheduler logs that Market's run
 * as failed and continues with the next.
 */
export function seedCertificationTypesJob(
  seed: SeedCertificationTypes,
  seedIssuers: SeedCertificationIssuers,
): JobDefinition {
  const logger = new Logger('SeedCertificationTypesJob');
  return {
    name: SEED_CERTIFICATION_TYPES_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const types = await seed.execute(context, {});
      const issuers = await seedIssuers.execute(context, {});
      const refused: string[] = [];
      for (const [part, result] of [
        ['types', types],
        ['issuers', issuers],
      ] as const) {
        if (!result.ok) {
          refused.push(result.error.code);
          continue;
        }
        logger.log({
          msg: SEED_CERTIFICATION_TYPES_JOB,
          part,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          ...result.value,
        });
      }
      if (refused.length > 0) {
        throw new Error(`${SEED_CERTIFICATION_TYPES_JOB} refused: ${refused.join(', ')}`);
      }
    },
  };
}
