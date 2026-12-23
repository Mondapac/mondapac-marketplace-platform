import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeExpiredPushDevices } from '../../application/use-cases/purge-expired-push-devices.use-case';

/** The job's name. */
export const PURGE_EXPIRED_PUSH_DEVICES_JOB = 'notifications.purge-expired-push-devices';

/**
 * `notifications.purge-expired-push-devices`, daily: for each hosted Market, the scheduler passes
 * the Market's system-actor context unchanged to {@link PurgeExpiredPushDevices} (rule `system`). A
 * refusal throws, so the scheduler logs that Market's run as failed and continues.
 */
export function purgeExpiredPushDevicesJob(purge: PurgeExpiredPushDevices): JobDefinition {
  const logger = new Logger('PurgeExpiredPushDevicesJob');
  return {
    name: PURGE_EXPIRED_PUSH_DEVICES_JOB,
    every: Temporal.Duration.from({ hours: 24 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) {
        throw new Error(`${PURGE_EXPIRED_PUSH_DEVICES_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: PURGE_EXPIRED_PUSH_DEVICES_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}
