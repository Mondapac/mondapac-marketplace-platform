import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { CashbackOnDelivery } from './application/use-cases/cashback-on-delivery.use-case';
import { CheckHeldReferral } from './application/use-cases/check-held-referral.use-case';
import { ClawBackOnRefund } from './application/use-cases/claw-back-on-refund.use-case';
import { ConfirmRedemptions } from './application/use-cases/confirm-redemptions.use-case';
import { QualifyReferralOnDelivery } from './application/use-cases/qualify-referral-on-delivery.use-case';
import { RecordCreditTakeBack } from './application/use-cases/record-credit-take-back.use-case';
import { ReleaseCancelledRedemptions } from './application/use-cases/release-cancelled-redemptions.use-case';
import { ORDERING_FACADE, OrderingModule, type OrderingFacade } from '../ordering';
import { APOLOGY_ORDERS } from './application/ports/apology-orders';
import { PAYMENTS_FACADE, PaymentsModule, type PaymentsFacade } from '../payments';
import { REFERRAL_SIGNALS } from './application/ports/referral-signals';
import { DELIVERED_ORDER_FACTS } from './application/ports/order-facts';
import { BoundApologyOrders } from './infrastructure/bound-apology-orders';
import { BoundDeliveredOrderFacts } from './infrastructure/bound-delivered-order-facts';
import { BoundReferralSignals } from './infrastructure/bound-referral-signals';
import { FacadeApologyOrders } from './infrastructure/facade-apology-orders';
import { FacadeDeliveredOrderFacts } from './infrastructure/facade-delivered-order-facts';
import { FacadeReferralSignals } from './infrastructure/facade-referral-signals';
import { PromotionsModule } from './promotions.module';
import {
  creditTakeBackSubscriptions,
  deliveryCreditSubscriptions,
  referralCheckSubscriptions,
  refundClawbackSubscriptions,
} from './presentation/subscribers/delivery-credit.subscriptions';
import { redemptionSubscriptions } from './presentation/subscribers/redemption.subscriptions';

/**
 * Subscribes promotions to ordering's events. It is a module of its own because `ordering`
 * imports `promotions` (checkout prices and redeems discounts, package T2), and the subscriptions
 * need ordering's event definitions: kept out of `PromotionsModule` and the promotions entry
 * point, no file cycle forms. Registered in `BINDING_MODULES` in `modules/index.ts`. It also binds
 * ordering's facade as the reader of a delivered seller order's facts (customers phase 4c), and
 * ordering's and payments' comparisons as the check of a friend referral (marketing 3.2).
 */
@Module({
  imports: [PromotionsModule, OrderingModule, PaymentsModule],
  providers: [
    // Phase 3: cashback and the refer-a-friend reward, after `ordering.seller-order-delivered.v1`.
    registerSubscriptionsFrom(
      'promotions',
      [CashbackOnDelivery, QualifyReferralOnDelivery],
      (cashback: CashbackOnDelivery, referral: QualifyReferralOnDelivery) =>
        deliveryCreditSubscriptions(cashback, referral),
    ),
    // Marketing plan PR 3.3: a held referral an admin released or wants compared again.
    registerSubscriptionsFrom('promotions', [CheckHeldReferral], (check: CheckHeldReferral) =>
      referralCheckSubscriptions(check),
    ),
    // Customers phase 4c-2: a refund after a cashback was credited takes part of it back.
    registerSubscriptionsFrom('promotions', [ClawBackOnRefund], (clawBack: ClawBackOnRefund) =>
      refundClawbackSubscriptions(clawBack),
    ),
    // An admin took back cashback or an invite reward after misuse.
    registerSubscriptionsFrom(
      'promotions',
      [RecordCreditTakeBack],
      (record: RecordCreditTakeBack) => creditTakeBackSubscriptions(record),
    ),
    // Package T2: an order's redemptions are confirmed when it is paid and released when it is
    // cancelled.
    registerSubscriptionsFrom(
      'promotions',
      [ConfirmRedemptions, ReleaseCancelledRedemptions],
      (confirm: ConfirmRedemptions, release: ReleaseCancelledRedemptions) =>
        redemptionSubscriptions(confirm, release),
    ),
  ],
})
export class PromotionsOrderEventsModule implements OnModuleInit {
  constructor(
    @Inject(DELIVERED_ORDER_FACTS) private readonly facts: BoundDeliveredOrderFacts,
    @Inject(APOLOGY_ORDERS) private readonly apologyOrders: BoundApologyOrders,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
    @Inject(REFERRAL_SIGNALS) private readonly signals: BoundReferralSignals,
    @Inject(PAYMENTS_FACADE) private readonly payments: PaymentsFacade,
  ) {}

  /**
   * Customers phase 4c: the delivery handlers read a seller order's facts from ordering. Marketing
   * PR 1.4: an apology coupon asks ordering whose order it is for.
   */
  onModuleInit(): void {
    this.facts.bind(new FacadeDeliveredOrderFacts(this.ordering));
    this.apologyOrders.bind(new FacadeApologyOrders(this.ordering));
    this.signals.bind(new FacadeReferralSignals(this.ordering, this.payments));
  }
}
