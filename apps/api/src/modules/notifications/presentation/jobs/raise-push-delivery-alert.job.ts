import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { RaisePushDeliveryAlert } from '../../application/use-cases/raise-push-delivery-alert.use-case';

/** The job's name. */
export const RAISE_PUSH_DELIVERY_ALERT_JOB = 'notifications.raise-push-delivery-alert';

/**
 * `notifications.raise-push-delivery-alert`, every 5 minutes: for each hosted Market, the scheduler
 * passes the Market's system-actor context unchanged to {@link RaisePushDeliveryAlert} (rule
 * `system`), which logs what it raised or closed. A refusal throws, so that Market's run counts as
 * failed and the next one tries again.
 */
export function raisePushDeliveryAlertJob(alert: RaisePushDeliveryAlert): JobDefinition {
  return {
    name: RAISE_PUSH_DELIVERY_ALERT_JOB,
    every: Temporal.Duration.from({ minutes: 5 }),
    async run(context: JobContext): Promise<void> {
      const result = await alert.execute(context, {});
      if (!result.ok) {
        throw new Error(`${RAISE_PUSH_DELIVERY_ALERT_JOB} refused: ${result.error.code}`);
      }
    },
  };
}
