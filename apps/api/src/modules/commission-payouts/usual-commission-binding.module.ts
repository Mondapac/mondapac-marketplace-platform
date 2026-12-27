import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { TAX_USUAL_COMMISSION, TaxModule, type LateBoundUsualCommission } from '../tax';
import { CommissionPayoutsModule } from './commission-payouts.module';
import {
  COMMISSION_PAYOUTS_GENERAL_RATE_FACADE,
  type CommissionPayoutsGeneralRateFacade,
} from './contracts';

/**
 * Gives `tax` the Market's general commission rate for "Try an amount" (ADR-0077). A module of its
 * own, registered beside the two in `modules/index.ts` and not exported from the commission-payouts
 * entry point: commission-payouts imports tax for the adviser topics, so tax may not import it back.
 */
@Module({ imports: [CommissionPayoutsModule, TaxModule] })
export class CommissionPayoutsUsualCommissionModule implements OnModuleInit {
  constructor(
    @Inject(TAX_USUAL_COMMISSION) private readonly usual: LateBoundUsualCommission,
    @Inject(COMMISSION_PAYOUTS_GENERAL_RATE_FACADE)
    private readonly commission: CommissionPayoutsGeneralRateFacade,
  ) {}

  onModuleInit(): void {
    this.usual.bind({
      rateBps: async (context) => {
        const read = await this.commission.generalRateBps(context);
        return read.ok ? read.value : null;
      },
    });
  }
}
