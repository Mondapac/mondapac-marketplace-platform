import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SyncStorefrontFooterTexts } from '../../application/use-cases/sync-footer-texts.use-case';

/** The job's name. */
export const SYNC_FOOTER_TEXTS_JOB = 'storefront.sync-default-footer-texts';

/**
 * `storefront.sync-default-footer-texts`: at worker start and then hourly, through
 * `SyncStorefrontFooterTexts` (rule `system`). Buyers see the Market's default footer until an admin
 * publishes one, and no event names that footer: this makes its texts translatable, also after a
 * release that changes them. The same texts change nothing.
 */
export function syncFooterTextsJob(sync: SyncStorefrontFooterTexts): JobDefinition {
  return {
    name: SYNC_FOOTER_TEXTS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await sync.execute(context, undefined);
      if (!result.ok) throw new Error(`${SYNC_FOOTER_TEXTS_JOB} refused: ${result.error.code}`);
    },
  };
}
