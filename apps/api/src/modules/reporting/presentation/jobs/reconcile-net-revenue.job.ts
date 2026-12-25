import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReconcileNetRevenue } from '../../application/use-cases/reconcile-net-revenue.use-case';

/** The job's name (also the name the reconcile's logs carry). */
export const RECONCILE_NET_REVENUE_JOB = 'reporting.reconcile-net-revenue';

/**
 * `reporting.reconcile-net-revenue`, daily (worker role): reads the orders and credits that may have
 * changed again from their owners, and every order that does not count yet, and repairs what differs
 * (net revenue, PR 2.2). The Market's system-actor context goes unchanged to the use case (rule
 * `system`). A refusal, or a fact that could not be written, throws, so the scheduler logs that
 * Market's run as failed. Logs counts only; `corrected` above zero means that an event was lost or
 * late, and the ids of those orders are in a warning of their own.
 */
export function reconcileNetRevenueJob(reconcile: ReconcileNetRevenue): JobDefinition {
  const logger = new Logger('ReconcileNetRevenueJob');
  return {
    name: RECONCILE_NET_REVENUE_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await reconcile.execute(context, {});
      if (!result.ok) {
        throw new Error(`${RECONCILE_NET_REVENUE_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: RECONCILE_NET_REVENUE_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failedFacts > 0) {
        throw new Error(
          `${RECONCILE_NET_REVENUE_JOB}: ${result.value.failedFacts} fact(s) not written`,
        );
      }
    },
  };
}
