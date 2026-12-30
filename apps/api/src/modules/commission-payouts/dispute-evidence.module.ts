import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  CUSTOMERS_PERSONAL_DATA_REVEAL_FACADE,
  CustomersModule,
  type CustomersPersonalDataRevealFacade,
} from '../customers';
import {
  NOTIFICATIONS_ORDER_MAILS_FACADE,
  NotificationsModule,
  type OrderMailsFacade,
} from '../notifications';
import {
  ORDERING_DISPUTE_EVIDENCE_FACADE,
  OrderingModule,
  type OrderingDisputeEvidenceFacade,
} from '../ordering';
import { SHIPPING_FACADE, ShippingModule, type ShippingFacade } from '../shipping';
import { DISPUTE_CASE_SOURCES } from './application/ports/dispute-case-sources';
import { CommissionPayoutsModule } from './commission-payouts.module';
import type { LateBoundDisputeCaseSources } from './infrastructure/late-bound-dispute-case-sources';

/**
 * Binds the work on a dispute case and its evidence pack (accounting PR 3.1) to the modules that own
 * the facts: ordering, shipping, notifications and customers. A module of its own, like
 * `CommissionPayoutsDisputesModule` and for the same reason (ordering imports commission-payouts). It
 * is registered beside them in `modules/index.ts` and not exported from the entry point.
 */
@Module({
  imports: [
    CommissionPayoutsModule,
    CustomersModule,
    NotificationsModule,
    OrderingModule,
    ShippingModule,
  ],
})
export class DisputeEvidenceModule implements OnModuleInit {
  constructor(
    @Inject(DISPUTE_CASE_SOURCES) private readonly sources: LateBoundDisputeCaseSources,
    @Inject(ORDERING_DISPUTE_EVIDENCE_FACADE)
    private readonly ordering: OrderingDisputeEvidenceFacade,
    @Inject(NOTIFICATIONS_ORDER_MAILS_FACADE) private readonly orderMails: OrderMailsFacade,
    @Inject(SHIPPING_FACADE) private readonly shipping: ShippingFacade,
    @Inject(CUSTOMERS_PERSONAL_DATA_REVEAL_FACADE)
    private readonly reveals: CustomersPersonalDataRevealFacade,
  ) {}

  onModuleInit(): void {
    this.sources.bind({
      ordering: this.ordering,
      orderMails: this.orderMails,
      shipping: this.shipping,
      reveals: this.reveals,
    });
  }
}
