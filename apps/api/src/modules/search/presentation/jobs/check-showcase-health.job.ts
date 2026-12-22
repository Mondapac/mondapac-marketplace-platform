import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import {
  MAX_RUN_MS,
  type JobContext,
  type JobDefinition,
} from '../../../../platform/scheduler/job-registry';
import type { CheckShowcaseHealth } from '../../application/use-cases/check-showcase-health.use-case';

export const CHECK_SHOWCASE_HEALTH_JOB = 'search.check-showcase-health';

/**
 * `search.check-showcase-health`, every 15 minutes (showcases phase 1, "Needs attention"): for
 * each hosted Market, the scheduler's system-actor context goes unchanged to
 * {@link CheckShowcaseHealth} (rule `system`). A refusal throws, so the scheduler logs that
 * Market's run as failed and continues; the old health rows stay. Idempotent: a second or
 * overlapping run replaces the same rows.
 */
export function checkShowcaseHealthJob(check: CheckShowcaseHealth): JobDefinition {
  const logger = new Logger('CheckShowcaseHealthJob');
  return {
    name: CHECK_SHOWCASE_HEALTH_JOB,
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: MAX_RUN_MS,
    // The admin list shows no health until the first run: run soon after the worker starts.
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await check.execute(context, {});
      if (!result.ok) {
        logger.error({
          msg: `${CHECK_SHOWCASE_HEALTH_JOB}.refused`,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          code: result.error.code,
        });
        throw new Error(`${CHECK_SHOWCASE_HEALTH_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: CHECK_SHOWCASE_HEALTH_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
