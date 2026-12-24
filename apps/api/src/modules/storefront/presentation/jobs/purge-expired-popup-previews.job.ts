import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeExpiredStorefrontPopupPreviews } from '../../application/use-cases/purge-expired-popup-previews.use-case';

/** The job's name. */
export const PURGE_EXPIRED_POPUP_PREVIEWS_JOB = 'storefront.purge-expired-popup-previews';

/**
 * `storefront.purge-expired-popup-previews`, hourly: for each hosted Market, the scheduler passes
 * the Market's system-actor context unchanged to {@link PurgeExpiredStorefrontPopupPreviews} (rule
 * `system`), so unsaved popup texts never outlive their link for long. A refusal throws, so the
 * scheduler logs that Market's run as failed and continues.
 */
export function purgeExpiredPopupPreviewsJob(
  purge: PurgeExpiredStorefrontPopupPreviews,
): JobDefinition {
  const logger = new Logger('PurgeExpiredPopupPreviewsJob');
  return {
    name: PURGE_EXPIRED_POPUP_PREVIEWS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) {
        throw new Error(`${PURGE_EXPIRED_POPUP_PREVIEWS_JOB} refused: ${result.error.code}`);
      }
      if (result.value.popupPreviews === 0) return;
      logger.log({
        msg: PURGE_EXPIRED_POPUP_PREVIEWS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
