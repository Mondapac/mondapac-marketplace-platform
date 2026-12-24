import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReconcileClubOrders } from '../../application/use-cases/reconcile-club-orders.use-case';

/** The job's name. */
export const RECONCILE_CLUB_ORDERS_JOB = 'memberships.reconcile-club-orders';

/**
 * `memberships.reconcile-club-orders`, at worker start and then hourly (worker role), one Market per
 * run: starts a sweep of the delivered orders once a day and otherwise goes on with an unfinished
 * one or does nothing. The first sweep is the backfill. The Market's system-actor context goes
 * unchanged to the use case (rule `system`). A refusal throws, so the scheduler logs that run as
 * failed and the next one goes on from the same page. Logs counts only.
 */
export function reconcileClubOrdersJob(reconcile: ReconcileClubOrders): JobDefinition {
  const logger = new Logger('ReconcileClubOrdersJob');
  return {
    name: RECONCILE_CLUB_ORDERS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 600_000,
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await reconcile.execute(context, {});
      if (!result.ok) throw new Error(`${RECONCILE_CLUB_ORDERS_JOB} refused: ${result.error.code}`);
      if (result.value.state === 'idle') return;
      logger.log({
        msg: RECONCILE_CLUB_ORDERS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
