import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { UpgradeCoreGroups } from '../../application/use-cases/upgrade-core-groups.use-case';

/** The job's name (core group plan, phase 3). */
export const UPGRADE_CORE_GROUPS_JOB = 'catalog.upgrade-core-groups';

/**
 * `catalog.upgrade-core-groups` (core group plan, phase 3): brings every feature set of each
 * hosted Market to the current Core group, at worker start and then hourly, through
 * `UpgradeCoreGroups` (rule `system`). Hourly, so a Market whose Core definitions the daily
 * attribute seed creates after this job's first run is upgraded within the hour. Safe to run twice
 * and concurrently: a family already current is left alone and a lost race is retried next run.
 * It is part of the software, not a starter seed, so `CATALOG_SEED_JOBS_OFF` does not switch it off.
 */
export function upgradeCoreGroupsJob(upgrade: UpgradeCoreGroups): JobDefinition {
  const logger = new Logger('UpgradeCoreGroupsJob');
  return {
    name: UPGRADE_CORE_GROUPS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await upgrade.execute(context, {});
      if (!result.ok) throw new Error(`${UPGRADE_CORE_GROUPS_JOB} refused: ${result.error.code}`);
      if (result.value.revised > 0 || result.value.refused > 0 || result.value.raced) {
        logger.log({
          msg: UPGRADE_CORE_GROUPS_JOB,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          ...result.value,
        });
      }
    },
  };
}
