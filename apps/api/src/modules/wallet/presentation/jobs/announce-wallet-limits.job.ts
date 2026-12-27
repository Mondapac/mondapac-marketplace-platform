import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { AnnounceWalletLimits } from '../../application/use-cases/announce-wallet-limits.use-case';

export const ANNOUNCE_WALLET_LIMITS_JOB = 'wallet.announce-limits';

/**
 * `wallet.announce-limits`, every ten minutes: one admin notice for each number of the wallet whose wait
 * ended. The number itself is in force from its start, whether or not this job runs.
 */
export function announceWalletLimitsJob(announce: AnnounceWalletLimits): JobDefinition {
  return {
    name: ANNOUNCE_WALLET_LIMITS_JOB,
    every: Temporal.Duration.from({ minutes: 10 }),
    maxRunMs: 60_000,
    async run(context: JobContext): Promise<void> {
      const result = await announce.execute(context, {});
      if (!result.ok)
        throw new Error(`${ANNOUNCE_WALLET_LIMITS_JOB} refused: ${result.error.code}`);
    },
  };
}
