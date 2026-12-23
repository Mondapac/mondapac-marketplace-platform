import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReleaseArchivedBrandProducts } from '../../application/use-cases/release-archived-brand-products.use-case';

export const RELEASE_ARCHIVED_BRAND_PRODUCTS_JOB = 'catalog.release-archived-brand-products';

/**
 * `catalog.release-archived-brand-products`: every hour per hosted Market, through
 * `ReleaseArchivedBrandProducts` (rule `system`; brands upgrade PR 2.3). Logs how many products it
 * released, when any. A refusal throws, so the scheduler logs that Market's run as failed.
 */
export function releaseArchivedBrandProductsJob(
  release: ReleaseArchivedBrandProducts,
): JobDefinition {
  const logger = new Logger('ReleaseArchivedBrandProductsJob');
  return {
    name: RELEASE_ARCHIVED_BRAND_PRODUCTS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await release.execute(context, {});
      if (!result.ok)
        throw new Error(`${RELEASE_ARCHIVED_BRAND_PRODUCTS_JOB} refused: ${result.error.code}`);
      if (result.value.released === 0) return;
      logger.log({
        msg: RELEASE_ARCHIVED_BRAND_PRODUCTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
