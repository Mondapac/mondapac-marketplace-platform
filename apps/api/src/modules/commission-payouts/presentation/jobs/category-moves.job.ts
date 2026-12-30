import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { FollowCategoryMoves } from '../../application/use-cases/follow-category-moves.use-case';

export const CATEGORY_MOVES_JOB = 'commission-payouts.category-moves';

/**
 * `commission-payouts.category-moves`, every 30 minutes: for each hosted Market, finds the products that came
 * into other categories. Until it ran, and for 30 days after it when the commission there is higher, an order
 * takes the lower of the two (ADR-0077).
 */
export function categoryMovesJob(follow: FollowCategoryMoves): JobDefinition {
  const logger = new Logger('CategoryMovesJob');
  return {
    name: CATEGORY_MOVES_JOB,
    every: Temporal.Duration.from({ minutes: 30 }),
    runAtStart: true,
    // A run that takes longer goes on; the next one beside it does no harm (`followCategoryMoves`).
    maxRunMs: 10 * 60_000,
    async run(context: JobContext): Promise<void> {
      const result = await follow.execute(context, {});
      if (!result.ok) throw new Error(`${CATEGORY_MOVES_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: CATEGORY_MOVES_JOB,
        ...result.value,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    },
  };
}
