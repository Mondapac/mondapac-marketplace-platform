import { Logger } from '@nestjs/common';
import { err } from '@mondapac/shared-kernel';
import type { ViewGeneralCommissionRate } from '../application/use-cases/view-general-commission-rate.use-case';
import type { CommissionPayoutsGeneralRateFacade } from '../contracts';

const logger = new Logger('GeneralCommissionRate');

/**
 * {@link CommissionPayoutsGeneralRateFacade} for the admin screens of other modules. A rate that cannot
 * be read is an answer there and not a failed page: tax's rates page must open to cancel a version.
 */
export const generalRateFacade = (
  view: Pick<ViewGeneralCommissionRate, 'execute'>,
): CommissionPayoutsGeneralRateFacade => ({
  generalRateBps: async (context) => {
    try {
      return await view.execute(context);
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      logger.error(`the general commission rate cannot be read (${name})`);
      return err({ code: 'commission-payouts.rate-unavailable' });
    }
  },
});
