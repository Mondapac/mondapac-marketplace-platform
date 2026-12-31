import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import {
  ORDERING_FACADE,
  ORDERING_ORDER_LABELS_FACADE,
  OrderingModule,
  type OrderingFacade,
  type OrderingOrderLabelsFacade,
} from '../ordering';
import {
  PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE,
  PAYMENTS_ACCOUNT_MATCH_FACADE,
  PAYMENTS_FACADE,
  PAYMENTS_MONEY_CHECK_FACADE,
  PAYMENTS_TRANSFER_PERMIT_FACADE,
  PaymentsModule,
  type PaymentsAccountFollowUpFacade,
  type PaymentsAccountMatchFacade,
  type PaymentsFacade,
  type PaymentsMoneyCheckFacade,
  type PaymentsTransferPermitFacade,
} from '../payments';
import { WALLET_MONEY_CHECK_FACADE, WalletModule, type WalletMoneyCheckFacade } from '../wallet';
import { DISPUTE_SOURCE, ORDER_PAYMENT_LOOKUP } from './application/ports/dispute-source';
import { CREDIT_BOOKS } from './application/ports/money-books';
import { MONEY_CHECK_SOURCE } from './application/ports/money-check-source';
import { ORDER_LABELS } from './application/ports/order-labels';
import { PAYOUT_ACCOUNT_STATES } from './application/ports/payout-account-states';
import { PAYMENTS_PAYOUTS } from './application/ports/payout-gateways';
import { ApplyTransferChange } from './application/use-cases/apply-transfer-change.use-case';
import { PlacePayoutReportHold } from './application/use-cases/place-payout-report-hold.use-case';
import { ReleaseCancelledRewards } from './application/use-cases/release-cancelled-rewards.use-case';
import { SyncDispute } from './application/use-cases/sync-dispute.use-case';
import { CommissionPayoutsModule } from './commission-payouts.module';
import type {
  LateBoundDisputeSource,
  LateBoundOrderPaymentLookup,
} from './infrastructure/late-bound-dispute-ports';
import type { LateBoundCreditBooks } from './infrastructure/late-bound-credit-books';
import type { LateBoundMoneyCheckSource } from './infrastructure/late-bound-money-check-source';
import type { LateBoundOrderLabels } from './infrastructure/late-bound-order-labels';
import type { LateBoundPaymentsPayouts } from './infrastructure/late-bound-payments-payouts';
import type { LateBoundPayoutAccountStates } from './infrastructure/late-bound-payout-account-states';
import { OrderingOrderLabels } from './infrastructure/ordering-order-labels';
import { OrderingOrderPaymentLookup } from './infrastructure/ordering-order-payment-lookup';
import { PaymentsMoneyCheckSource } from './infrastructure/payments-money-check-source';
import { PaymentsPayoutAccountStates } from './infrastructure/payments-payout-account-states';
import { PaymentsFacadePayouts } from './infrastructure/payments-payouts';
import { PaymentsDisputeSource } from './infrastructure/payments-dispute-source';
import { WalletCreditBooks } from './infrastructure/wallet-credit-books';
import { disputeSubscriptions } from './presentation/subscribers/dispute.subscriptions';
import { payoutReportSubscriptions } from './presentation/subscribers/payout-report.subscriptions';
import { rewardSubscriptions } from './presentation/subscribers/reward.subscriptions';
import { transferSubscriptions } from './presentation/subscribers/transfer.subscriptions';

/**
 * Binds the dispute consumer of commission-payouts to payments and ordering (package 8b), the
 * payout run's calls and consumer to payments (package 6d), the admin pages to ordering's order
 * references (accounting PR 0.2), the nightly money checks to wallet's credit books (1.4) and the Held money
 * list to payments' account states (2.2). It is a module of its own because payments imports
 * ordering and ordering imports commission-payouts:
 * `CommissionPayoutsModule` provides these ports refusing until this module binds the real
 * ones at start, and registers nothing from payments; this module (which imports all three) holds
 * the subscription to payments' event and is registered beside them in `modules/index.ts`. It is
 * not exported from the commission-payouts entry point, so no file cycle forms.
 */
@Module({
  imports: [CommissionPayoutsModule, PaymentsModule, OrderingModule, WalletModule],
  providers: [
    registerSubscriptionsFrom('commission-payouts', [SyncDispute], (sync: SyncDispute) =>
      disputeSubscriptions(sync),
    ),
    // Marketing plan PR 3.6: a cancelled order gives back the commission rewards it held.
    registerSubscriptionsFrom(
      'commission-payouts',
      [ReleaseCancelledRewards],
      (release: ReleaseCancelledRewards) => rewardSubscriptions(release),
    ),
    // Package 6d: payments' transfer-changed event settles the payout it belongs to.
    registerSubscriptionsFrom(
      'commission-payouts',
      [ApplyTransferChange],
      (apply: ApplyTransferChange) => transferSubscriptions(apply),
    ),
    // Condition HP-2: "this wasn't me" about the payout account holds the seller's payouts.
    registerSubscriptionsFrom(
      'commission-payouts',
      [PlacePayoutReportHold],
      (place: PlacePayoutReportHold) => payoutReportSubscriptions(place),
    ),
  ],
})
export class CommissionPayoutsDisputesModule implements OnModuleInit {
  constructor(
    @Inject(DISPUTE_SOURCE) private readonly source: LateBoundDisputeSource,
    @Inject(ORDER_PAYMENT_LOOKUP) private readonly orders: LateBoundOrderPaymentLookup,
    @Inject(PAYMENTS_PAYOUTS) private readonly payouts: LateBoundPaymentsPayouts,
    @Inject(MONEY_CHECK_SOURCE) private readonly money: LateBoundMoneyCheckSource,
    @Inject(CREDIT_BOOKS) private readonly credit: LateBoundCreditBooks,
    @Inject(ORDER_LABELS) private readonly labels: LateBoundOrderLabels,
    @Inject(PAYOUT_ACCOUNT_STATES) private readonly states: LateBoundPayoutAccountStates,
    @Inject(PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE)
    private readonly followUps: PaymentsAccountFollowUpFacade,
    @Inject(PAYMENTS_FACADE) private readonly payments: PaymentsFacade,
    @Inject(PAYMENTS_TRANSFER_PERMIT_FACADE)
    private readonly permits: PaymentsTransferPermitFacade,
    @Inject(PAYMENTS_ACCOUNT_MATCH_FACADE) private readonly accounts: PaymentsAccountMatchFacade,
    @Inject(PAYMENTS_MONEY_CHECK_FACADE)
    private readonly moneyChecks: PaymentsMoneyCheckFacade,
    @Inject(WALLET_MONEY_CHECK_FACADE) private readonly walletBooks: WalletMoneyCheckFacade,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
    @Inject(ORDERING_ORDER_LABELS_FACADE)
    private readonly orderLabels: OrderingOrderLabelsFacade,
  ) {}

  onModuleInit(): void {
    this.source.bind(new PaymentsDisputeSource(this.payments));
    this.orders.bind(new OrderingOrderPaymentLookup(this.ordering));
    this.labels.bind(new OrderingOrderLabels(this.orderLabels));
    this.money.bind(new PaymentsMoneyCheckSource(this.moneyChecks));
    this.credit.bind(new WalletCreditBooks(this.walletBooks));
    this.states.bind(new PaymentsPayoutAccountStates(this.followUps));
    this.payouts.bind(new PaymentsFacadePayouts(this.payments, this.permits, this.accounts));
  }
}
