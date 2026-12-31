import type { AdminStripeEventDependencies } from './application/admin-stripe-event-flow';
import type { AccountFeeDependencies } from './application/account-fee-flow';
import { ACCOUNT_FEE_STORE } from './application/ports/account-fee-store';
import { STRIPE_ACCOUNT_FEE_READER } from './application/ports/stripe-account-fee-reader';
import { AccountFeeTotalQuery } from './application/use-cases/account-fee-total.use-case';
import { ReadAccountFees } from './application/use-cases/read-account-fees.use-case';
import { readAccountFeesJob } from './presentation/jobs/read-account-fees.job';
import { ADMIN_NAMES } from './application/ports/admin-names';
import { STRIPE_EVENT_LIST_STORE } from './application/ports/stripe-event-list.store';
import { ExportStripeEvents } from './application/use-cases/export-stripe-events.use-case';
import { ListStripeEvents } from './application/use-cases/list-stripe-events.use-case';
import { RerunStripeEvent } from './application/use-cases/rerun-stripe-event.use-case';
import { ReviewStripeEvent } from './application/use-cases/review-stripe-event.use-case';
import { StripeEventRerunProbe } from './application/use-cases/stripe-event-rerun-probe.use-case';
import { StripeEventReviewProbe } from './application/use-cases/stripe-event-review-probe.use-case';
import { ViewStripeEvent } from './application/use-cases/view-stripe-event.use-case';
import { AdminStripeEventsController } from './presentation/admin-stripe-events.controller';
import { CountFailedWebhooks } from './application/use-cases/count-failed-webhooks.use-case';
import { CountRestrictedAccounts } from './application/use-cases/count-restricted-accounts.use-case';
import { CountSellerPayoutsBlocked } from './application/use-cases/count-seller-payouts-blocked.use-case';
import {
  PAYMENTS_WORK_QUEUE_COUNT_READER,
  type PaymentsWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { PaymentsWorkQueueFacadeImplementation } from './presentation/payments-work-queue.facade';
import { PAYMENTS_WORK_QUEUE_FACADE } from './contracts/payments-work-queue.facade';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { AdminCustomerPaymentsController } from './presentation/admin-customer-payments.controller';
import { AdminCustomerDisputesExport } from './application/use-cases/admin-customer-disputes-export.use-case';
import { AdminCustomerDisputes } from './application/use-cases/admin-customer-disputes.use-case';
import { AdminCustomerPaymentsExport } from './application/use-cases/admin-customer-payments-export.use-case';
import { AdminCustomerPayments } from './application/use-cases/admin-customer-payments.use-case';
import type { CustomerPaymentsDependencies } from './application/customer-payments-flow';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CHECK,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { SECURITY_EVENTS } from '../../platform/security-events/security-events';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { STRIPE_LIVE_MODE } from '../../platform/config/stripe-mode';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { IDENTITY_FACADE, IdentityModule } from '../identity';
import { ORDERING_FACADE, ORDERING_MONEY_CHECK_FACADE, OrderingModule } from '../ordering';
import type { PaymentsDependencies } from './application/payments-dependencies';
import {
  CONNECTED_ACCOUNT_STORE,
  type ConnectedAccountStore,
} from './application/ports/connected-account-store';
import {
  PAYOUT_ACCOUNT_FINGERPRINTS,
  type PayoutAccountFingerprints,
} from './application/ports/payout-account-fingerprints';
import { CONNECT_GATEWAY } from './application/ports/connect-gateway';
import { DISPUTE_STORE } from './application/ports/dispute-store';
import { EXTERNAL_ACCOUNT_KEYRING } from './application/ports/external-account-keyring';
import { FEE_STORE } from './application/ports/fee-store';
import { PAYMENTS_POLICY } from './application/ports/payments-policy';
import { STRIPE_DISPUTE_READER } from './application/ports/stripe-dispute-reader';
import { STRIPE_EVENT_INBOX } from './application/ports/stripe-event-inbox';
import { STRIPE_INTENT_READER } from './application/ports/stripe-intent-reader';
import { STRIPE_SIGNATURE } from './application/ports/stripe-signature';
import { STRIPE_TRANSFER_GATEWAY } from './application/ports/transfer-gateway';
import { TRANSFER_STORE } from './application/ports/transfer-store';
import { FOLLOW_UP_LIMITS_PORT } from './application/ports/follow-up-limits';
import { PAYOUT_ACCOUNT_REMINDER_STORE } from './application/ports/payout-account-reminder-store';
import { SELLER_STANDING } from './application/ports/seller-standing';
import type { AccountFollowUpDependencies } from './application/account-follow-up-flow';
import { AccountStandings } from './application/use-cases/account-standings.use-case';
import { AccountFollowUps } from './application/use-cases/account-follow-ups.use-case';
import { CheckConnectedAccount } from './application/use-cases/check-connected-account.use-case';
import { RemindPayoutAccount } from './application/use-cases/remind-payout-account.use-case';
import { AbandonTransfer } from './application/use-cases/abandon-transfer.use-case';
import type { AdminAccountListDependencies } from './application/admin-account-list-flow';
import { CONNECTED_ACCOUNT_LIST_READER } from './application/ports/connected-account-list.reader';
import type { AdminAccountViewDependencies } from './application/admin-account-flow';
import { SELLER_NAMES } from './application/ports/seller-names';
import { AdminExportConnectedAccounts } from './application/use-cases/admin-export-connected-accounts.use-case';
import { AdminListConnectedAccounts } from './application/use-cases/admin-list-connected-accounts.use-case';
import { SellersModule } from '../sellers';
import { AdminViewConnectedAccount } from './application/use-cases/admin-view-connected-account.use-case';
import { ApplyStripeEvents } from './application/use-cases/apply-stripe-events.use-case';
import { BackfillFees } from './application/use-cases/backfill-fees.use-case';
import { ConnectPayoutAccount } from './application/use-cases/connect-payout-account.use-case';
import { DisputeOfQuery } from './application/use-cases/dispute-of.use-case';
import { EnqueueFeeRead } from './application/use-cases/enqueue-fee-read.use-case';
import { InstructTransfer } from './application/use-cases/instruct-transfer.use-case';
import { CloseConnectedAccount } from './application/use-cases/close-connected-account.use-case';
import { CompareOrderCard } from './application/use-cases/compare-order-card.use-case';
import { DisputesOfOrderQuery } from './application/use-cases/disputes-of-order.use-case';
import { OpenDisputeAmong } from './application/use-cases/open-dispute-among.use-case';
import { OpenPayoutAccountLink } from './application/use-cases/open-payout-account-link.use-case';
import { OrderDisputeFactsQuery } from './application/use-cases/order-dispute-facts.use-case';
import { OrderFeeFactsQuery } from './application/use-cases/order-fee-facts.use-case';
import { PayoutReadinessQuery } from './application/use-cases/payout-readiness.use-case';
import { LastPayoutAccountChange } from './application/use-cases/last-payout-account-change.use-case';
import {
  PermitTransferAboveLimit,
  type PermitTransferDependencies,
} from './application/use-cases/permit-transfer-above-limit.use-case';
import { TRANSFER_PERMIT_STORE } from './application/ports/transfer-permit-store';
import {
  PAYMENTS_TRANSFER_PERMIT_FACADE,
  type PaymentsTransferPermitFacade,
} from './contracts/payments-transfer-permit.facade';
import { PayoutAccountChangeOf } from './application/use-cases/payout-account-change.use-case';
import { SamePayoutAccount } from './application/use-cases/same-payout-account.use-case';
import { ReconcileCardPayments } from './application/use-cases/reconcile-card-payments.use-case';
import { ReadFees } from './application/use-cases/read-fees.use-case';
import { PlatformBalanceQuery } from './application/use-cases/platform-balance.use-case';
import { ResolveTransfers } from './application/use-cases/resolve-transfers.use-case';
import { SyncPayoutSchedules } from './application/use-cases/sync-payout-schedules.use-case';
import { CheckMoneyDay } from './application/use-cases/check-money-day.use-case';
import { LookAtMoneyAgain } from './application/use-cases/look-at-money-again.use-case';
import { RecordMissedTransfers } from './application/use-cases/record-missed-transfers.use-case';
import type { MoneyCheckDependencies } from './application/money-check-dependencies';
import { STRIPE_MONEY_READER } from './application/ports/stripe-money-reader';
import { TransferByKeyQuery } from './application/use-cases/transfer-by-key.use-case';
import { TransferOfQuery } from './application/use-cases/transfer-of.use-case';
import type { AdminReportDependencies } from './application/account-report-flow';
import { PAYOUT_ACCOUNT_REPORT_STORE } from './application/ports/payout-account-report-store';
import { ReportPayoutAccountChange } from './application/use-cases/report-payout-account-change.use-case';
import { ReportPayoutAccountChangeForSeller } from './application/use-cases/report-payout-account-change-for-seller.use-case';
import { ResolvePayoutAccountReport } from './application/use-cases/resolve-payout-account-change-report.use-case';
import { WithdrawPayoutAccountReport } from './application/use-cases/withdraw-payout-account-change-report.use-case';
import { AdminPayoutReportsController } from './presentation/admin-payout-reports.controller';
import { ViewPayoutAccount } from './application/use-cases/view-payout-account.use-case';
import { ReceiveStripeEvent } from './application/use-cases/receive-stripe-event.use-case';
import {
  PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE,
  type PaymentsAccountFollowUpFacade,
  PAYMENTS_ACCOUNT_MATCH_FACADE,
  PAYMENTS_FACADE,
  PAYMENTS_REPORTING_FACADE,
  type PaymentsAccountMatchFacade,
} from './contracts';
import {
  PAYMENTS_MONEY_CHECK_FACADE,
  type PaymentsMoneyCheckFacade,
} from './contracts/payments-money-check.facade';
import {
  PAYMENTS_PERMISSIONS,
  PAYMENTS_STRIPE_EVENT_RERUN,
  PAYMENTS_STRIPE_EVENT_REVIEW,
} from './contracts/permissions';
import { PAYMENTS_STEP_UP_ACTIONS } from './contracts/step-up';
import { PAYMENTS_AUDIT_ACTIONS } from './domain/audit';
import { PAYMENTS_EVENTS } from './domain/events';
import { paymentsProviders } from './infrastructure/payments-providers';
import { backfillFeesJob } from './presentation/jobs/backfill-fees.job';
import { reconcileCardPaymentsJob } from './presentation/jobs/reconcile-card-payments.job';
import { readFeesJob } from './presentation/jobs/read-fees.job';
import { resolveTransfersJob } from './presentation/jobs/resolve-transfers.job';
import { syncPayoutSchedulesJob } from './presentation/jobs/sync-payout-schedules.job';
import { applyStripeEventsJob } from './presentation/jobs/apply-stripe-events.job';
import { AdminConnectedAccountsController } from './presentation/admin-connected-accounts.controller';
import { PaymentsFacadeImplementation } from './presentation/payments.facade';
import { PaymentsReportingFacadeImplementation } from './presentation/payments-reporting.facade';
import { feeReadSubscriptions } from './presentation/subscribers/fee-reads.subscriptions';
import { SellerPayoutAccountController } from './presentation/seller-payout-account.controller';
import { StripeWebhookController } from './presentation/stripe-webhook.controller';
import { ListsModule, registerLists } from '../lists';
import { PAYMENTS_LISTS } from './application/saved-filters/list-definitions';

const STRIPE_EVENT_PORTS: readonly [
  keyof Omit<AdminStripeEventDependencies, 'probes'>,
  InjectionToken,
][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['liveMode', STRIPE_LIVE_MODE],
  ['events', STRIPE_EVENT_LIST_STORE],
  ['reader', STRIPE_INTENT_READER],
  ['adminNames', ADMIN_NAMES],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['sheetWriter', SHEET_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The admin page Stripe events (accounting 1.5): their own ports, and who may run one again or review it. */
function stripeEventUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: AdminStripeEventDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      StripeEventRerunProbe,
      StripeEventReviewProbe,
      ...STRIPE_EVENT_PORTS.map(([, token]) => token),
    ],
    useFactory: (
      gate: UseCaseGate,
      rerun: StripeEventRerunProbe,
      review: StripeEventReviewProbe,
      ...values: unknown[]
    ) =>
      new type(gate, {
        ...Object.fromEntries(STRIPE_EVENT_PORTS.map(([name], index) => [name, values[index]])),
        probes: {
          [PAYMENTS_STRIPE_EVENT_RERUN.key]: rerun,
          [PAYMENTS_STRIPE_EVENT_REVIEW.key]: review,
        },
      } as unknown as AdminStripeEventDependencies),
  };
}

type UseCaseClass<U> = new (gate: UseCaseGate, deps: PaymentsDependencies) => U;

const PORTS: readonly [keyof PaymentsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['liveMode', STRIPE_LIVE_MODE],
  ['inbox', STRIPE_EVENT_INBOX],
  ['signature', STRIPE_SIGNATURE],
  ['reader', STRIPE_INTENT_READER],
  ['disputeReader', STRIPE_DISPUTE_READER],
  ['disputes', DISPUTE_STORE],
  ['fees', FEE_STORE],
  ['outbox', OUTBOX_WRITER],
  ['ordering', ORDERING_FACADE],
  ['accounts', CONNECTED_ACCOUNT_STORE],
  ['connect', CONNECT_GATEWAY],
  ['reports', PAYOUT_ACCOUNT_REPORT_STORE],
  ['transfers', TRANSFER_STORE],
  ['permits', TRANSFER_PERMIT_STORE],
  ['transferGateway', STRIPE_TRANSFER_GATEWAY],
  ['keyring', EXTERNAL_ACCOUNT_KEYRING],
  ['policy', PAYMENTS_POLICY],
  ['identity', IDENTITY_FACADE],
  ['audit', AUDIT_WRITER],
  ['securityEvents', SECURITY_EVENTS],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** Every payments use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PaymentsDependencies,
      ),
  };
}

type ViewUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminAccountViewDependencies) => U;

const VIEW_PORTS: readonly [keyof AdminAccountViewDependencies, InjectionToken][] = [
  ...PORTS,
  ['sellerNames', SELLER_NAMES],
];

/** The admin one-account view: the shared payments ports plus the store-name read. */
function viewUseCaseProvider<U>(type: ViewUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...VIEW_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          VIEW_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AdminAccountViewDependencies,
      ),
  };
}

type ReportUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminReportDependencies) => U;

const REPORT_PORTS: readonly [keyof AdminReportDependencies, InjectionToken][] = [
  ...VIEW_PORTS,
  ['stepUp', STEP_UP_CONSUMER],
];

/** An admin's steps with a code on a payout account (conditions HP-2, HP-3), and the one-account view. */
function reportUseCaseProvider<U>(type: ReportUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...REPORT_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          REPORT_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AdminReportDependencies,
      ),
  };
}

type MoneyCheckUseCaseClass<U> = new (gate: UseCaseGate, deps: MoneyCheckDependencies) => U;

const MONEY_CHECK_PORTS: readonly [keyof MoneyCheckDependencies, InjectionToken][] = [
  ...PORTS,
  ['stripeMoney', STRIPE_MONEY_READER],
  ['orderMoney', ORDERING_MONEY_CHECK_FACADE],
];

/** The nightly comparison with Stripe (accounting 1.3): the shared ports and the books it reads. */
function moneyCheckUseCaseProvider<U>(type: MoneyCheckUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...MONEY_CHECK_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          MONEY_CHECK_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as MoneyCheckDependencies,
      ),
  };
}

type FollowUpUseCaseClass<U> = new (gate: UseCaseGate, deps: AccountFollowUpDependencies) => U;

const FOLLOW_UP_PORTS: readonly [keyof AccountFollowUpDependencies, InjectionToken][] = [
  ...VIEW_PORTS,
  ['reminders', PAYOUT_ACCOUNT_REMINDER_STORE],
  ['limits', FOLLOW_UP_LIMITS_PORT],
  ['standing', SELLER_STANDING],
];

/** "Check now", "Remind" and the state of many accounts (accounting 2.2). */
function followUpUseCaseProvider<U>(type: FollowUpUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...FOLLOW_UP_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          FOLLOW_UP_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AccountFollowUpDependencies,
      ),
  };
}

type ListUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminAccountListDependencies) => U;

const LIST_PORTS: readonly [keyof AdminAccountListDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['list', CONNECTED_ACCOUNT_LIST_READER],
  ['sellerNames', SELLER_NAMES],
  ['sheetWriter', SHEET_WRITER],
  ['clock', CLOCK],
];

/** The admin Seller accounts list (super list 22) and its export: read only, their own ports. */
function listUseCaseProvider<U>(type: ListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...LIST_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          LIST_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AdminAccountListDependencies,
      ),
  };
}

/**
 * Payments (Phase 5, speed mode). Package 2: the Stripe webhook receiver. The endpoint verifies
 * and stores each event once; the worker job re-reads its object from Stripe and applies it
 * through `ORDERING_FACADE` as the system actor. Package 3: the seller's Stripe Connect Express
 * payout account (create, hosted onboarding page, state from account events) and the
 * `PAYMENTS_FACADE` readiness answer for payouts. The leftovers of package 3: a bank change starts
 * a waiting period that pauses Stripe payouts (one job writes the schedule), changing the payout
 * account needs a recent two-step code from identity, and an admin can read the accounts. Package
 * 8a: dispute events are stored like the Checkout events, the worker records each dispute in
 * `payments.disputes` and publishes `payments.dispute-changed.v1`; `disputeOf` reads them.
 * Package 6c: `instructTransfer`, `transferByKey` and `abandonTransfer` send a transfer to a
 * seller's connected account once, behind the live check of the account's hash; the resolve job
 * and the transfer webhooks record what Stripe created; `payments.transfer-changed.v1` tells the
 * outcome. Net revenue PR 1.3: the worker reads the fee Stripe took on each captured payment and
 * dispute into `payments.fee_charges` (`payments.fee-charged.v1`), and `PAYMENTS_REPORTING_FACADE`
 * answers fees and disputes by order for `reporting`. All in the mode of this server
 * (ADR-0086).
 */
@Module({
  imports: [OrderingModule, IdentityModule, ListsModule, SellersModule],
  controllers: [
    StripeWebhookController,
    SellerPayoutAccountController,
    AdminConnectedAccountsController,
    AdminPayoutReportsController,
    AdminCustomerPaymentsController,
    AdminStripeEventsController,
  ],
  providers: [
    ...[CountFailedWebhooks, CountRestrictedAccounts, CountSellerPayoutsBlocked].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, PAYMENTS_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: PaymentsWorkQueueCountReader,
      ) => new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: PAYMENTS_WORK_QUEUE_FACADE,
      inject: [CountFailedWebhooks, CountRestrictedAccounts, CountSellerPayoutsBlocked],
      useFactory: (
        failedWebhooks: CountFailedWebhooks,
        restrictedAccounts: CountRestrictedAccounts,
        sellerPayoutsBlocked: CountSellerPayoutsBlocked,
      ) =>
        new PaymentsWorkQueueFacadeImplementation(
          failedWebhooks,
          restrictedAccounts,
          sellerPayoutsBlocked,
        ),
    },
    PersistenceModule.auditWriterFor('payments'),
    PersistenceModule.securityEventsFor('payments'),
    PersistenceModule.outboxWriterFor('payments'),
    registerEvents('payments', PAYMENTS_EVENTS),
    registerAuditActions('payments', PAYMENTS_AUDIT_ACTIONS),
    registerPermissions('payments', PAYMENTS_PERMISSIONS),
    registerLists('payments', PAYMENTS_LISTS),
    registerStepUpActions('payments', PAYMENTS_STEP_UP_ACTIONS),
    ...paymentsProviders,
    SubjectRateLimits,
    useCaseProvider(ReceiveStripeEvent),
    useCaseProvider(ApplyStripeEvents),
    useCaseProvider(ConnectPayoutAccount),
    useCaseProvider(OpenPayoutAccountLink),
    useCaseProvider(ViewPayoutAccount),
    useCaseProvider(ReportPayoutAccountChange),
    useCaseProvider(WithdrawPayoutAccountReport),
    reportUseCaseProvider(CloseConnectedAccount),
    reportUseCaseProvider(ReportPayoutAccountChangeForSeller),
    reportUseCaseProvider(ResolvePayoutAccountReport),
    useCaseProvider(PayoutReadinessQuery),
    useCaseProvider(DisputeOfQuery),
    useCaseProvider(InstructTransfer),
    useCaseProvider(TransferByKeyQuery),
    useCaseProvider(TransferOfQuery),
    useCaseProvider(AbandonTransfer),
    useCaseProvider(PlatformBalanceQuery),
    useCaseProvider(ResolveTransfers),
    useCaseProvider(DisputesOfOrderQuery),
    useCaseProvider(CompareOrderCard),
    useCaseProvider(OpenDisputeAmong),
    useCaseProvider(SyncPayoutSchedules),
    useCaseProvider(EnqueueFeeRead),
    useCaseProvider(ReadFees),
    useCaseProvider(ReconcileCardPayments),
    useCaseProvider(BackfillFees),
    ...[ReadAccountFees, AccountFeeTotalQuery].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ACCOUNT_FEE_STORE,
        STRIPE_ACCOUNT_FEE_READER,
        PAYMENTS_POLICY,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: AccountFeeDependencies['unitOfWork'],
        fees: AccountFeeDependencies['fees'],
        reader: AccountFeeDependencies['reader'],
        policy: AccountFeeDependencies['policy'],
        ids: AccountFeeDependencies['ids'],
        clock: AccountFeeDependencies['clock'],
      ) => new type(gate, { unitOfWork, fees, reader, policy, ids, clock }),
    })),
    useCaseProvider(OrderFeeFactsQuery),
    useCaseProvider(OrderDisputeFactsQuery),
    useCaseProvider(LastPayoutAccountChange),
    {
      provide: PermitTransferAboveLimit,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        CONNECTED_ACCOUNT_STORE,
        TRANSFER_PERMIT_STORE,
        PAYMENTS_POLICY,
        STEP_UP_CHECK,
        AUDIT_WRITER,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: PermitTransferDependencies['unitOfWork'],
        accounts: PermitTransferDependencies['accounts'],
        permits: PermitTransferDependencies['permits'],
        policy: PermitTransferDependencies['policy'],
        stepUp: PermitTransferDependencies['stepUp'],
        audit: PermitTransferDependencies['audit'],
        ids: PermitTransferDependencies['ids'],
        clock: PermitTransferDependencies['clock'],
      ) =>
        new PermitTransferAboveLimit(gate, {
          unitOfWork,
          accounts,
          permits,
          policy,
          stepUp,
          audit,
          ids,
          clock,
        }),
    },
    {
      provide: PAYMENTS_TRANSFER_PERMIT_FACADE,
      inject: [PermitTransferAboveLimit, LastPayoutAccountChange],
      useFactory: (
        permit: PermitTransferAboveLimit,
        lastChange: LastPayoutAccountChange,
      ): PaymentsTransferPermitFacade => ({
        permitAboveLimit: (context, request) => permit.execute(context, request),
        lastPayoutAccountChange: (context, sellerId) => lastChange.execute(context, { sellerId }),
      }),
    },
    moneyCheckUseCaseProvider(CheckMoneyDay),
    moneyCheckUseCaseProvider(LookAtMoneyAgain),
    moneyCheckUseCaseProvider(RecordMissedTransfers),
    {
      provide: PAYMENTS_MONEY_CHECK_FACADE,
      inject: [CheckMoneyDay, LookAtMoneyAgain, RecordMissedTransfers],
      useFactory: (
        day: CheckMoneyDay,
        again: LookAtMoneyAgain,
        record: RecordMissedTransfers,
      ): PaymentsMoneyCheckFacade => ({
        checkDay: (context, request) => day.execute(context, request),
        lookAgain: (context, request) => again.execute(context, request),
        recordTransfers: (context, request) => record.execute(context, request),
      }),
    },
    listUseCaseProvider(AdminListConnectedAccounts),
    listUseCaseProvider(AdminExportConnectedAccounts),
    viewUseCaseProvider(AdminViewConnectedAccount),
    {
      provide: StripeEventRerunProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new StripeEventRerunProbe(gate),
    },
    {
      provide: StripeEventReviewProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new StripeEventReviewProbe(gate),
    },
    stripeEventUseCaseProvider(ListStripeEvents),
    stripeEventUseCaseProvider(ExportStripeEvents),
    stripeEventUseCaseProvider(ViewStripeEvent),
    stripeEventUseCaseProvider(RerunStripeEvent),
    stripeEventUseCaseProvider(ReviewStripeEvent),
    followUpUseCaseProvider(CheckConnectedAccount),
    followUpUseCaseProvider(RemindPayoutAccount),
    followUpUseCaseProvider(AccountFollowUps),
    useCaseProvider(AccountStandings),
    {
      provide: PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE,
      inject: [AccountFollowUps, AccountStandings],
      useFactory: (
        followUps: AccountFollowUps,
        standings: AccountStandings,
      ): PaymentsAccountFollowUpFacade => ({
        accountFollowUps: (context, sellerIds) => followUps.execute(context, { sellerIds }),
        accountStandings: (context, sellerIds) => standings.execute(context, { sellerIds }),
      }),
    },
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    ...[
      AdminCustomerPayments,
      AdminCustomerPaymentsExport,
      AdminCustomerDisputes,
      AdminCustomerDisputesExport,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ORDERING_FACADE,
        DISPUTE_STORE,
        AUDIT_WRITER,
        STEP_UP_CONSUMER,
        SHEET_WRITER,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: CustomerPaymentsDependencies['unitOfWork'],
        ordering: CustomerPaymentsDependencies['ordering'],
        disputes: CustomerPaymentsDependencies['disputes'],
        audit: CustomerPaymentsDependencies['audit'],
        stepUp: CustomerPaymentsDependencies['stepUp'],
        sheetWriter: CustomerPaymentsDependencies['sheetWriter'],
        clock: CustomerPaymentsDependencies['clock'],
      ) => new type(gate, { unitOfWork, ordering, disputes, audit, stepUp, sheetWriter, clock }),
    })),
    {
      provide: SamePayoutAccount,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CONNECTED_ACCOUNT_STORE, PAYOUT_ACCOUNT_FINGERPRINTS],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        accounts: ConnectedAccountStore,
        fingerprints: PayoutAccountFingerprints,
      ) => new SamePayoutAccount(gate, { unitOfWork, accounts, fingerprints }),
    },
    {
      provide: PayoutAccountChangeOf,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CONNECTED_ACCOUNT_STORE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        accounts: ConnectedAccountStore,
        clock: Clock,
      ) => new PayoutAccountChangeOf(gate, { unitOfWork, accounts, clock }),
    },
    {
      provide: PAYMENTS_ACCOUNT_MATCH_FACADE,
      inject: [SamePayoutAccount, PayoutAccountChangeOf],
      useFactory: (
        same: SamePayoutAccount,
        change: PayoutAccountChangeOf,
      ): PaymentsAccountMatchFacade => ({
        samePayoutAccount: (context, first, second) => same.execute(context, { first, second }),
        payoutAccountChange: (context, sellerId, since) =>
          change.execute(context, { sellerId, since }),
      }),
    },
    {
      provide: PAYMENTS_FACADE,
      inject: [
        PayoutReadinessQuery,
        DisputeOfQuery,
        InstructTransfer,
        TransferByKeyQuery,
        AbandonTransfer,
        DisputesOfOrderQuery,
        CompareOrderCard,
        OpenDisputeAmong,
        PlatformBalanceQuery,
        TransferOfQuery,
      ],
      useFactory: (
        readiness: PayoutReadinessQuery,
        disputes: DisputeOfQuery,
        instruct: InstructTransfer,
        byKey: TransferByKeyQuery,
        abandon: AbandonTransfer,
        orderDisputes: DisputesOfOrderQuery,
        cards: CompareOrderCard,
        openDisputes: OpenDisputeAmong,
        balance: PlatformBalanceQuery,
        transfer: TransferOfQuery,
      ) =>
        new PaymentsFacadeImplementation(
          readiness,
          disputes,
          instruct,
          byKey,
          abandon,
          orderDisputes,
          cards,
          openDisputes,
          balance,
          transfer,
        ),
    },
    {
      provide: PAYMENTS_REPORTING_FACADE,
      inject: [OrderFeeFactsQuery, OrderDisputeFactsQuery, AccountFeeTotalQuery],
      useFactory: (
        fees: OrderFeeFactsQuery,
        disputes: OrderDisputeFactsQuery,
        accountFees: AccountFeeTotalQuery,
      ) => new PaymentsReportingFacadeImplementation(fees, disputes, accountFees),
    },
    registerJobsFrom(
      'payments',
      [
        ApplyStripeEvents,
        SyncPayoutSchedules,
        ResolveTransfers,
        ReadFees,
        BackfillFees,
        ReconcileCardPayments,
        ReadAccountFees,
      ],
      (
        apply: ApplyStripeEvents,
        sync: SyncPayoutSchedules,
        resolve: ResolveTransfers,
        readFees: ReadFees,
        backfill: BackfillFees,
        reconcile: ReconcileCardPayments,
        accountFees: ReadAccountFees,
      ) => [
        applyStripeEventsJob(apply),
        syncPayoutSchedulesJob(sync),
        resolveTransfersJob(resolve),
        readFeesJob(readFees),
        backfillFeesJob(backfill),
        reconcileCardPaymentsJob(reconcile),
        readAccountFeesJob(accountFees),
      ],
    ),
    registerSubscriptionsFrom('payments', [EnqueueFeeRead], (enqueue: EnqueueFeeRead) =>
      feeReadSubscriptions(enqueue),
    ),
  ],
  exports: [
    PAYMENTS_FACADE,
    PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE,
    PAYMENTS_ACCOUNT_MATCH_FACADE,
    // For commission-payouts only (test/payments-transfer-permit-importers.spec.ts).
    PAYMENTS_TRANSFER_PERMIT_FACADE,
    // For commission-payouts only (test/money-check-importers.spec.ts).
    PAYMENTS_MONEY_CHECK_FACADE,
    PAYMENTS_WORK_QUEUE_FACADE,
    PAYMENTS_REPORTING_FACADE,
  ],
})
export class PaymentsModule {}
