import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendFoodFactsReminders } from '../../application/use-cases/send-food-facts-reminders.use-case';

/** The job's name (diet and allergen DA2 part 4). */
export const SEND_FOOD_FACTS_REMINDERS_JOB = 'catalog.send-food-facts-reminders';

/**
 * `catalog.send-food-facts-reminders`: every 6 hours per hosted Market, through
 * `SendFoodFactsReminders` (rule `system`). A year is counted in instants, so the hour of the run
 * does not matter; each product is reminded once per verification in its own conditional unit, so
 * a late or overlapping run is safe. A refusal throws, so the scheduler logs that Market's run as
 * failed and continues.
 */
export function sendFoodFactsRemindersJob(send: SendFoodFactsReminders): JobDefinition {
  const logger = new Logger('SendFoodFactsRemindersJob');
  return {
    name: SEND_FOOD_FACTS_REMINDERS_JOB,
    every: Temporal.Duration.from({ hours: 6 }),
    maxRunMs: 120_000,
    async run(context: JobContext): Promise<void> {
      const result = await send.execute(context, {});
      if (!result.ok) throw new Error(`${SEND_FOOD_FACTS_REMINDERS_JOB} refused`);
      logger.debug({
        msg: SEND_FOOD_FACTS_REMINDERS_JOB,
        reminded: result.value.reminded,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    },
  };
}
