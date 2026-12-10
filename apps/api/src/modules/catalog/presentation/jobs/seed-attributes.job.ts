import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SeedAttributes } from '../../application/use-cases/seed-attributes.use-case';
import type { UpgradeCoreGroups } from '../../application/use-cases/upgrade-core-groups.use-case';

/** The job's name (catalog design 7.2). */
export const SEED_ATTRIBUTES_JOB = 'catalog.seed-attributes';

/**
 * `catalog.seed-attributes` (catalog design 7.2; slice 3): the seed routine per hosted Market, at
 * worker start and then daily, through `SeedAttributes` (rule `system`). Safe to run twice and
 * concurrently: it only creates what is missing. A refusal throws, so the scheduler logs that
 * Market's run as failed and continues with the next.
 *
 * After seeding, the run brings the Market's feature sets to the current Core group at once
 * (core group plan, phase 3), so a Core member the seed has just created does not leave admin
 * saves refused until the next hourly `catalog.upgrade-core-groups` run. That job stays the
 * backstop (and the only runner where `CATALOG_SEED_JOBS_OFF` switches this job off).
 */
export function seedAttributesJob(seed: SeedAttributes, upgrade: UpgradeCoreGroups): JobDefinition {
  const logger = new Logger('SeedAttributesJob');
  return {
    name: SEED_ATTRIBUTES_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await seed.execute(context, {});
      if (!result.ok) throw new Error(`${SEED_ATTRIBUTES_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: SEED_ATTRIBUTES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      const core = await upgrade.execute(context, {});
      if (!core.ok)
        throw new Error(`${SEED_ATTRIBUTES_JOB} core upgrade refused: ${core.error.code}`);
      if (core.value.revised > 0 || core.value.refused > 0 || core.value.raced) {
        logger.log({
          msg: `${SEED_ATTRIBUTES_JOB}.core-upgrade`,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          ...core.value,
        });
      }
    },
  };
}
