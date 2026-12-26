import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RollUpGuestSignUps } from '../../application/use-cases/roll-up-guest-sign-ups.use-case';

/** The job's name. */
export const ROLL_UP_GUEST_SIGN_UPS_JOB = 'reporting.roll-up-guest-sign-ups';

/**
 * `reporting.roll-up-guest-sign-ups`, hourly (worker role; the scheduler has no wall-clock time):
 * counts each UTC day of sign-ups once, on its 30th day, and has identity delete what it was counted
 * from, days before identity's own purge would. The Market's system-actor context goes unchanged to
 * the use case (rule `system`). Safe to repeat and to overlap. A day an owner could not answer
 * throws after the others are done, so the scheduler logs the run as failed. Logs counts only.
 */
export function rollUpGuestSignUpsJob(rollUp: RollUpGuestSignUps): JobDefinition {
  const logger = new Logger('RollUpGuestSignUpsJob');
  return {
    name: ROLL_UP_GUEST_SIGN_UPS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 600_000,
    async run(context: JobContext): Promise<void> {
      const result = await rollUp.execute(context, {});
      if (!result.ok) {
        throw new Error(`${ROLL_UP_GUEST_SIGN_UPS_JOB} refused: ${result.error.code}`);
      }
      logger.log({
        msg: ROLL_UP_GUEST_SIGN_UPS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
      if (result.value.failedDays > 0) {
        throw new Error(
          `${ROLL_UP_GUEST_SIGN_UPS_JOB}: ${result.value.failedDays} day(s) not counted`,
        );
      }
    },
  };
}
