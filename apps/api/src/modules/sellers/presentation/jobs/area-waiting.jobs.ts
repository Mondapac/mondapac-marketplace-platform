import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { NotifyOpenedAreas } from '../../application/use-cases/notify-opened-areas.use-case';
import type { PurgeAreaWaiting } from '../../application/use-cases/purge-area-waiting.use-case';

export const PURGE_AREA_WAITING_JOB = 'sellers.purge-area-waiting';
export const NOTIFY_OPENED_AREAS_JOB = 'sellers.notify-opened-areas';

/**
 * The two jobs of the waiting list (data design 3.16), for each hosted Market with the scheduler's
 * system-actor context: every ten minutes the mails to the people whose area opened, every hour the
 * clean-up. Safe to run twice and at once. A refusal throws, so that Market's run is logged as failed.
 */
export function areaWaitingJobs(
  notify: NotifyOpenedAreas,
  purge: PurgeAreaWaiting,
): JobDefinition[] {
  const logger = new Logger('SellersAreaWaitingJobs');
  const job = (
    name: string,
    every: Temporal.Duration,
    useCase: NotifyOpenedAreas | PurgeAreaWaiting,
  ): JobDefinition => ({
    name,
    every,
    async run(context: JobContext): Promise<void> {
      const result = await useCase.execute(context);
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
      logger.log({
        msg: name,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  });
  return [
    job(NOTIFY_OPENED_AREAS_JOB, Temporal.Duration.from({ minutes: 10 }), notify),
    job(PURGE_AREA_WAITING_JOB, Temporal.Duration.from({ hours: 1 }), purge),
  ];
}
