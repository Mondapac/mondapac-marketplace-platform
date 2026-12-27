import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { EraseExpiredConnections } from '../../application/use-cases/erase-expired-connections.use-case';

export const ERASE_EXPIRED_CONNECTIONS_JOB = 'settings.erase-expired-connections';

/**
 * `settings.erase-expired-connections`: every hour, per hosted Market, the drafts nobody confirmed and
 * the keys kept for a restore lose their values once their time has passed (ADR-0080 decision 6). A
 * restore checks the time itself, so a late run never brings a key back. Logs a count only.
 */
export function eraseExpiredConnectionsJob(erase: EraseExpiredConnections): JobDefinition {
  const logger = new Logger('EraseExpiredConnectionsJob');
  return {
    name: ERASE_EXPIRED_CONNECTIONS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      const result = await erase.execute(context, {});
      if (!result.ok) {
        throw new Error(`${ERASE_EXPIRED_CONNECTIONS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: ERASE_EXPIRED_CONNECTIONS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
