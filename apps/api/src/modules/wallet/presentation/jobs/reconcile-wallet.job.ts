import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { ReconcileWallet } from '../../application/use-cases/reconcile-wallet.use-case';

export const RECONCILE_WALLET_JOB = 'wallet.reconcile';

/**
 * `wallet.reconcile`, daily: for each hosted Market, the scheduler's system-actor context goes
 * unchanged to `ReconcileWallet` (rule `system`), which checks the wallet books against themselves
 * and changes no money. Each mismatch is one error line with the check and the id of the wallet
 * account or journal, never a customer or an amount; the admins get one notice (see the use case).
 */
export function reconcileWalletJob(reconcile: ReconcileWallet): JobDefinition {
  const logger = new Logger('ReconcileWalletJob');
  return {
    name: RECONCILE_WALLET_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await reconcile.execute(context, {});
      if (!result.ok) throw new Error(`${RECONCILE_WALLET_JOB} refused: ${result.error.code}`);
      const { mismatches, journalsRead, complete, readError } = result.value;
      const fields = { marketId: context.market.marketId, correlationId: context.correlationId };
      for (const { check, subject } of mismatches) {
        logger.error({ msg: `${RECONCILE_WALLET_JOB}.mismatch`, ...fields, check, subject });
      }
      const summary = { ...fields, mismatches: mismatches.length, journalsRead, complete };
      if (complete) logger.log({ msg: RECONCILE_WALLET_JOB, ...summary });
      else logger.warn({ msg: `${RECONCILE_WALLET_JOB}.incomplete`, ...summary });
      if (readError !== null) {
        throw new Error(`${RECONCILE_WALLET_JOB}: the journals could not be read (${readError})`);
      }
    },
  };
}
