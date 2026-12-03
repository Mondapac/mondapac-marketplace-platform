import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { CancelUncollectedPickups } from '../../application/use-cases/cancel-uncollected-pickups.use-case';

export const CANCEL_UNCOLLECTED_PICKUPS_JOB = 'ordering.cancel-uncollected-pickups';

/**
 * `ordering.cancel-uncollected-pickups`, every 5 minutes (seller accept flow, phase 2, part B2):
 * for each hosted Market, the scheduler's system-actor context goes unchanged to
 * `CancelUncollectedPickups` (rule `system`), which cancels and refunds in full every ready pickup
 * seller order its buyer has not collected the Market's grace hours after it was ready. Safe to run
 * twice and concurrently: the guarded stamp lets one cancellation through, and a handover with the
 * buyer's code that commits first wins. Does nothing while the Market's `tax.refundCredit.enabled`
 * is off.
 */
export function cancelUncollectedPickupsJob(cancel: CancelUncollectedPickups): JobDefinition {
  const logger = new Logger('CancelUncollectedPickupsJob');
  return {
    name: CANCEL_UNCOLLECTED_PICKUPS_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    async run(context: JobContext): Promise<void> {
      const result = await cancel.execute(context, {});
      if (!result.ok) throw new Error(`${CANCEL_UNCOLLECTED_PICKUPS_JOB} refused`);
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const problem of result.value.skipped) {
        logger.warn({ msg: 'ordering.collect-deadline.skipped', ...fields, ...problem });
      }
      const { expired, answered } = result.value;
      if (expired > 0 || answered > 0) {
        logger.log({
          msg: CANCEL_UNCOLLECTED_PICKUPS_JOB,
          ...fields,
          cancelled: expired,
          answered,
        });
      }
    },
  };
}
