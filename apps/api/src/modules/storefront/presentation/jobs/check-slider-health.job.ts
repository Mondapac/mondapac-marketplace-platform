import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { CheckStorefrontSliderHealth } from '../../application/use-cases/check-slider-health.use-case';

/** The job's name (slider PR 4.2). */
export const CHECK_SLIDER_HEALTH_JOB = 'storefront.check-slider-health';

/**
 * `storefront.check-slider-health`: hourly per hosted Market, through `CheckStorefrontSliderHealth`
 * (rule `system`). Rings the admin panel's bell once for each new warning of a slider a published
 * page shows. A refusal (a link owner or the database not answering) writes nothing; the next hour
 * tries again.
 */
export function checkSliderHealthJob(check: CheckStorefrontSliderHealth): JobDefinition {
  const logger = new Logger('CheckSliderHealthJob');
  return {
    name: CHECK_SLIDER_HEALTH_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 120_000,
    runAtStart: false,
    async run(context: JobContext): Promise<void> {
      const result = await check.execute(context, {});
      if (!result.ok) throw new Error(`${CHECK_SLIDER_HEALTH_JOB} refused: ${result.error.code}`);
      if (result.value.alerts > 0) {
        logger.log({
          msg: CHECK_SLIDER_HEALTH_JOB,
          ...result.value,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
      }
    },
  };
}
