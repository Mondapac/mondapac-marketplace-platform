import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReconcileCardPayments } from '../../application/use-cases/reconcile-card-payments.use-case';

export const RECONCILE_CARD_PAYMENTS_JOB = 'payments.reconcile-card-payments';

/**
 * `payments.reconcile-card-payments`, every minute (worker role): for each hosted Market, the
 * scheduler's system-actor context goes unchanged to `ReconcileCardPayments` (rule `system`). Safe to
 * overlap: an order is handed to one run. The log has counts only.
 */
export function reconcileCardPaymentsJob(reconcile: ReconcileCardPayments): JobDefinition {
  const logger = new Logger('ReconcileCardPaymentsJob');
  return {
    name: RECONCILE_CARD_PAYMENTS_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    // At most 20 orders, each a few calls to Stripe.
    maxRunMs: 300_000,
    async run(context: JobContext): Promise<void> {
      const result = await reconcile.execute(context, {});
      if (!result.ok) {
        throw new Error(`${RECONCILE_CARD_PAYMENTS_JOB} refused: ${result.error.code}`);
      }
      const { confirmed, cancelled, waiting } = result.value;
      if (confirmed + cancelled + waiting === 0) return;
      logger.log({
        msg: RECONCILE_CARD_PAYMENTS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        confirmed,
        cancelled,
        waiting,
      });
    },
  };
}
