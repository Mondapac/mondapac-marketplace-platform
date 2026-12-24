import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReconcileDeliveryCosts } from '../../application/use-cases/reconcile-delivery-costs.use-case';

/** The job's name (also the name the reconcile's logs carry). */
export const RECONCILE_DELIVERY_COSTS_JOB = 'reporting.reconcile-delivery-costs';

/**
 * `reporting.reconcile-delivery-costs`, daily (worker role): reads the deliveries changed in the last
 * seven days, and every one whose cost is still open, again from their owners (delivery cost
 * report, PR 1.3). The Market's system-actor context goes unchanged to the use case (rule
 * `system`). A refusal, or a delivery that could not be written, throws, so the scheduler logs that
 * Market's run as failed. Logs counts only.
 */
export function reconcileDeliveryCostsJob(reconcile: ReconcileDeliveryCosts): JobDefinition {
  const logger = new Logger('ReconcileDeliveryCostsJob');
  return {
    name: RECONCILE_DELIVERY_COSTS_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await reconcile.execute(context, {});
      if (!result.ok) {
        throw new Error(`${RECONCILE_DELIVERY_COSTS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: RECONCILE_DELIVERY_COSTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failedFacts > 0) {
        throw new Error(
          `${RECONCILE_DELIVERY_COSTS_JOB}: ${result.value.failedFacts} fact(s) not written`,
        );
      }
    },
  };
}
