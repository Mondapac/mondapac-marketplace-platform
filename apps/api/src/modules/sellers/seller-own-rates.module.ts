import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { err } from '@mondapac/shared-kernel';
import {
  COMMISSION_PAYOUTS_OWN_RATES_FACADE,
  CommissionPayoutsModule,
  type CommissionPayoutsOwnRatesFacade,
} from '../commission-payouts';
import { OWN_COMMISSION_RATES } from './application/ports/own-commission-rates';
import type { LateBoundOwnCommissionRates } from './infrastructure/late-bound-own-commission-rates';
import { SellersModule } from './sellers.module';

/**
 * Binds the own commission rates of the admin's Sellers list to commission-payouts (ADR-0077). A module
 * of its own because commission-payouts imports sellers, registered beside them in `modules/index.ts`
 * like `SellerHealthModule`. Not exported from the sellers entry point.
 */
@Module({ imports: [SellersModule, CommissionPayoutsModule] })
export class SellerOwnRatesModule implements OnModuleInit {
  constructor(
    @Inject(OWN_COMMISSION_RATES) private readonly rates: LateBoundOwnCommissionRates,
    @Inject(COMMISSION_PAYOUTS_OWN_RATES_FACADE)
    private readonly commission: CommissionPayoutsOwnRatesFacade,
  ) {}

  onModuleInit(): void {
    const { commission } = this;
    this.rates.bind({
      of: async (context, sellerIds) => {
        const read = await commission.ownRates(context, sellerIds);
        if (read.ok) return read;
        return err(
          read.error.code === 'commission-payouts.rate-unavailable' ? 'unavailable' : 'denied',
        );
      },
    });
  }
}
