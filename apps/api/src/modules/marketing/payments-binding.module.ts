import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  PAYMENTS_ACCOUNT_MATCH_FACADE,
  PaymentsModule,
  type PaymentsAccountMatchFacade,
} from '../payments';
import { REFERRAL_BANK_ACCOUNTS } from './application/ports/referral-facts';
import type { LateBoundReferralBankAccounts } from './infrastructure/facade-referral-facts';
import { MarketingModule } from './marketing.module';

/**
 * Binds the bank account comparison of the shop referral to payments (marketing plan PR 3.5). A
 * module of its own because payments imports ordering and ordering imports marketing, as
 * `CommissionPayoutsDisputesModule` is. Registered beside them in `modules/index.ts` and not
 * exported from marketing's entry point, so no file cycle forms.
 */
@Module({ imports: [MarketingModule, PaymentsModule] })
export class MarketingPaymentsModule implements OnModuleInit {
  constructor(
    @Inject(REFERRAL_BANK_ACCOUNTS) private readonly accounts: LateBoundReferralBankAccounts,
    @Inject(PAYMENTS_ACCOUNT_MATCH_FACADE) private readonly payments: PaymentsAccountMatchFacade,
  ) {}

  onModuleInit(): void {
    this.accounts.bind({
      same: async (context, first, second) => {
        const read = await this.payments.samePayoutAccount(context, first, second);
        return read.ok ? read.value : 'unavailable';
      },
      change: async (context, sellerId, since) => {
        const read = await this.payments.payoutAccountChange(context, sellerId, since);
        return read.ok ? read.value : 'unavailable';
      },
    });
  }
}
