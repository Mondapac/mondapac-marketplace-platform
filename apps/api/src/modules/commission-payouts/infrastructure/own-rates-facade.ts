import { Logger } from '@nestjs/common';
import { err } from '@mondapac/shared-kernel';
import type { ListOwnRates } from '../application/use-cases/list-own-rates.use-case';
import type { CommissionPayoutsOwnRatesFacade } from '../contracts';

const logger = new Logger('OwnCommissionRates');

/** {@link CommissionPayoutsOwnRatesFacade}: a read that fails is an answer, so the Sellers list still opens. */
export const ownRatesFacade = (
  list: Pick<ListOwnRates, 'execute'>,
): CommissionPayoutsOwnRatesFacade => ({
  ownRates: async (context, sellerIds) => {
    try {
      return await list.execute(context, sellerIds);
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      logger.error(`the sellers' own commission rates cannot be read (${name})`);
      return err({ code: 'commission-payouts.rate-unavailable' });
    }
  },
});
