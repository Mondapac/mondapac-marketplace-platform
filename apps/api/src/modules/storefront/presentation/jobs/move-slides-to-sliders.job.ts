import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { MoveStorefrontSlidesToSliders } from '../../application/use-cases/move-slides-to-sliders.use-case';

/** The job's name (slider PR 1.4). */
export const MOVE_SLIDES_TO_SLIDERS_JOB = 'storefront.move-slides-to-sliders';

/**
 * `storefront.move-slides-to-sliders`: at worker start and then hourly per hosted Market, through
 * `MoveStorefrontSlidesToSliders` (rule `system`). The first run of a Market moves today's slides
 * in one unit and writes the row that says so; every later run reads that row and does nothing. A
 * refusal (the home page's own checks, a full library) changes nothing and is tried again next hour.
 */
export function moveSlidesToSlidersJob(move: MoveStorefrontSlidesToSliders): JobDefinition {
  const logger = new Logger('MoveSlidesToSlidersJob');
  return {
    name: MOVE_SLIDES_TO_SLIDERS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 120_000,
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await move.execute(context, {});
      if (!result.ok) {
        throw new Error(`${MOVE_SLIDES_TO_SLIDERS_JOB} refused: ${result.error.code}`);
      }
      if (result.value.notPlaced !== null) {
        // Home top waits in the library under a name that says so; an admin places it.
        logger.warn({
          msg: `${MOVE_SLIDES_TO_SLIDERS_JOB} left Home top off the home page`,
          reason: result.value.notPlaced,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
      }
      if (result.value.moved) {
        logger.log({
          msg: MOVE_SLIDES_TO_SLIDERS_JOB,
          ...result.value,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
      }
    },
  };
}
