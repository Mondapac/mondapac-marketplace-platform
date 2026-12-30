import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { ORDERING_FACADE, OrderingModule, type OrderingFacade } from '../ordering';
import {
  PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE,
  PaymentsModule,
  type PaymentsAccountFollowUpFacade,
} from '../payments';
import { PAYOUT_ACCOUNT_FACTS } from './application/ports/payout-account-cases';
import { FacadePayoutAccountFacts } from './infrastructure/facade-payout-account-facts';
import type { LateBoundPayoutAccountFacts } from './infrastructure/late-bound-payout-account-facts';
import { SellersModule } from './sellers.module';

/**
 * Tells sellers who has no payout account and when its first order was paid (lawyer's answer 8). A
 * module of its own because payments and ordering import sellers; registered beside them in
 * `modules/index.ts`, like `SellerHealthModule`, and not exported from the sellers entry point.
 */
@Module({ imports: [SellersModule, OrderingModule, PaymentsModule] })
export class SellerPayoutAccountModule implements OnModuleInit {
  constructor(
    @Inject(PAYOUT_ACCOUNT_FACTS) private readonly facts: LateBoundPayoutAccountFacts,
    @Inject(PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE)
    private readonly payments: PaymentsAccountFollowUpFacade,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
  ) {}

  onModuleInit(): void {
    this.facts.bind(new FacadePayoutAccountFacts(this.payments, this.ordering));
  }
}
