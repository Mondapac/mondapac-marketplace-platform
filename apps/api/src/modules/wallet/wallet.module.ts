import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { CountCreditRequests } from './application/use-cases/count-credit-requests.use-case';
import {
  WALLET_WORK_QUEUE_COUNT_READER,
  type WalletWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import {
  WALLET_MONEY_CHECK_FACADE,
  type WalletMoneyCheckFacade,
} from './contracts/wallet-money-check.facade';
import { WALLET_WORK_QUEUE_FACADE } from './contracts/wallet-work-queue.facade';
import { WalletWorkQueueFacadeImplementation } from './presentation/wallet-work-queue.facade';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import { CHANGE_TRAIL } from '../../platform/audit/change-trail';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { SHEET_WRITER } from '../../platform/list-export';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import {
  changeTrailProvider,
  IDENTITY_FACADE,
  IdentityModule,
  type IdentityFacade,
} from '../identity';
import {
  CREDIT_ROW_KEYS,
  type AdminCreditListDependencies,
} from './application/admin-credit-list-flow';
import { ADMIN_CREDIT_LIST_READER } from './application/ports/admin-credit-list.reader';
import {
  ADMIN_CREDIT_REPORT_READER,
  POINTS_CREDIT_READER,
  type AdminCreditReportReader,
  type PointsCreditReader,
} from './application/ports/admin-credit-report.reader';
import { ADMIN_CREDIT_REPOSITORY } from './application/ports/admin-credit.repository';
import {
  CREDIT_SETTLEMENT_REPOSITORY,
  type CreditSettlementRepository,
} from './application/ports/credit-settlement.repository';
import { CREDIT_PEOPLE } from './application/ports/credit-people';
import { MARKET_SETTING_REPOSITORY } from './application/ports/market-setting.repository';
import { WALLET_LIMITS_READER, WALLET_POLICY } from './application/ports/wallet-policy';
import { WALLET_ADMINS, type WalletAdmins } from './application/ports/wallet-admins';
import {
  WALLET_LIMIT_REPOSITORY,
  type WalletLimitRepository,
} from './application/ports/wallet-limit.repository';
import { walletLimitDependencies } from './application/wallet-limits-flow';
import { AdminWalletLimitsController } from './presentation/wallet-limits.controller';
import { announceWalletLimitsJob } from './presentation/jobs/announce-wallet-limits.job';
import { WALLET_REPOSITORY, type WalletRepository } from './application/ports/wallet.repository';
import { AnnounceWalletLimits } from './application/use-cases/announce-wallet-limits.use-case';
import { ApproveWalletLimit } from './application/use-cases/approve-wallet-limit.use-case';
import { CancelWalletLimit } from './application/use-cases/cancel-wallet-limit.use-case';
import { ChangeWalletLimit } from './application/use-cases/change-wallet-limit.use-case';
import { ViewWalletLimitHistory } from './application/use-cases/view-wallet-limit-history.use-case';
import { ViewWalletLimits } from './application/use-cases/view-wallet-limits.use-case';
import { ApproveAdminCredit } from './application/use-cases/approve-admin-credit.use-case';
import { AdminCreditsByIdQuery } from './application/use-cases/admin-credits-by-id.use-case';
import { PointsCreditsByIdQuery } from './application/use-cases/points-credits-by-id.use-case';
import { PointsCreditsGivenQuery } from './application/use-cases/points-credits-given.use-case';
import { AdminCreditsGivenQuery } from './application/use-cases/admin-credits-given.use-case';
import { AdminBalanceOf } from './application/use-cases/admin-balance-of.use-case';
import { AdminCustomerCreditsOf } from './application/use-cases/admin-customer-credits-of.use-case';
import { AdminCustomersWithCreditOf } from './application/use-cases/admin-customers-with-credit-of.use-case';
import { BalanceOf } from './application/use-cases/balance-of.use-case';
import { CaptureHold } from './application/use-cases/capture-hold.use-case';
import { CreditSettleProbe } from './application/use-cases/credit-settle-probe.use-case';
import { TakeBackCredit } from './application/use-cases/take-back-credit.use-case';
import { ViewCreditSummary } from './application/use-cases/view-credit-summary.use-case';
import { ViewTakeBack } from './application/use-cases/view-take-back.use-case';
import { CreditApproveProbe } from './application/use-cases/credit-approve-probe.use-case';
import { ExportAdminCreditRequests } from './application/use-cases/export-admin-credit-requests.use-case';
import { ExpireAdminCreditRequests } from './application/use-cases/expire-admin-credit-requests.use-case';
import { ExpireWalletCredit } from './application/use-cases/expire-wallet-credit.use-case';
import { ClawBackCredit } from './application/use-cases/claw-back-credit.use-case';
import { GrantCredit } from './application/use-cases/grant-credit.use-case';
import { HoldOwnCredit } from './application/use-cases/hold-own-credit.use-case';
import { OwnCreditMovements } from './application/use-cases/own-credit-movements.use-case';
import { PointsCreditCostQuery } from './application/use-cases/points-credit-cost.use-case';
import { OwnPromoCreditSpent } from './application/use-cases/own-promo-credit-spent.use-case';
import { OwnSpendConfirmLimit } from './application/use-cases/own-spend-confirm-limit.use-case';
import { OwnSpendableCredit } from './application/use-cases/own-spendable-credit.use-case';
import { ReleaseOwnCredit } from './application/use-cases/release-own-credit.use-case';
import { OwnBalanceOf } from './application/use-cases/own-balance-of.use-case';
import { SettleCredit } from './application/use-cases/settle-credit.use-case';
import { ApproveSettlement } from './application/use-cases/approve-settlement.use-case';
import { ExpireSettlements } from './application/use-cases/expire-settlements.use-case';
import { LastSettledAt } from './application/use-cases/last-settled-at.use-case';
import { ListWaitingSettlements } from './application/use-cases/list-waiting-settlements.use-case';
import { RejectSettlement } from './application/use-cases/reject-settlement.use-case';
import { TakenBackCreditOf } from './application/use-cases/taken-back-credit-of.use-case';
import { TakenBackOfGrant } from './application/use-cases/taken-back-of-grant.use-case';
import { SettledCreditOf } from './application/use-cases/settled-credit-of.use-case';
import type { WaitingSettlementsDependencies } from './application/waiting-settlements-flow';
import { IssueAdminCredit } from './application/use-cases/issue-admin-credit.use-case';
import { ListAdminCreditRequests } from './application/use-cases/list-admin-credit-requests.use-case';
import { PlaceHold } from './application/use-cases/place-hold.use-case';
import { RejectAdminCredit } from './application/use-cases/reject-admin-credit.use-case';
import { CompareWalletBooks } from './application/use-cases/compare-books.use-case';
import { ReconcileWallet } from './application/use-cases/reconcile-wallet.use-case';
import { ReleaseHold } from './application/use-cases/release-hold.use-case';
import { ReturnCredit } from './application/use-cases/return-credit.use-case';
import { SetWalletStatus } from './application/use-cases/set-wallet-status.use-case';
import { ViewCustomerHistory } from './application/use-cases/view-customer-history.use-case';
import { ViewCustomerWallet } from './application/use-cases/view-customer-wallet.use-case';
import { ViewMyHistory } from './application/use-cases/view-my-history.use-case';
import { ViewMyWallet } from './application/use-cases/view-my-wallet.use-case';
import { ViewWalletSettingsHistory } from './application/use-cases/view-wallet-settings-history.use-case';
import { ViewWalletSettings } from './application/use-cases/view-wallet-settings.use-case';
import type { OwnCreditDependencies } from './application/own-credit-flow';
import { OWN_CREDIT_READER } from './application/ports/own-credit.reader';
import type { AdminCreditDependencies } from './application/wallet-dependencies';
import {
  WALLET_AUDIT_ACTIONS,
  WALLET_FACADE,
  WALLET_PERMISSIONS,
  WALLET_REPORTING_FACADE,
  WALLET_SETTLEMENT_FACADE,
  WALLET_STEP_UP_ACTIONS,
} from './contracts';
import { WALLET_EVENTS } from './domain/events';
import { IdentityCreditPeople } from './infrastructure/identity-credit-people';
import { walletProviders } from './infrastructure/wallet-providers';
import { monthEndProviders } from './infrastructure/month-end-providers';
import { WALLET_MONTH_END_FACADE } from './contracts/month-end.contract';
import { expireAdminCreditRequestsJob } from './presentation/jobs/expire-admin-credit-requests.job';
import { expireSettlementsJob } from './presentation/jobs/expire-settlements.job';
import { expireWalletCreditJob } from './presentation/jobs/expire-wallet-credit.job';
import { reconcileWalletJob } from './presentation/jobs/reconcile-wallet.job';
import { AdminSettleCreditController } from './presentation/settle-credit.controller';
import { AdminWalletCreditController } from './presentation/admin-credit.controller';
import { AdminWalletController, CustomerWalletController } from './presentation/wallet.controller';
import { WalletFacadeImplementation } from './presentation/wallet.facade';
import { WalletSettlementFacadeImplementation } from './presentation/wallet-settlement.facade';
import { WalletReportingFacadeImplementation } from './presentation/wallet-reporting.facade';
import { createSystemChangeRegistrar, SYSTEM_REQUEST_RECORDER } from '../system-requests';
import { WALLET_REVIEW_AREA, WALLET_STATUS_SUBJECT_KIND } from './application/wallet-review';
import { WalletStatusReverter } from './application/wallet-reverter';
import { ListsModule, registerLists } from '../lists';
import { WALLET_LISTS } from './application/saved-filters/list-definitions';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: AdminCreditDependencies) => U;

const PORTS: readonly [keyof AdminCreditDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['wallet', WALLET_REPOSITORY],
  ['settings', MARKET_SETTING_REPOSITORY],
  ['policy', WALLET_POLICY],
  ['limits', WALLET_LIMITS_READER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
  ['stepUp', STEP_UP_CONSUMER],
  ['credits', ADMIN_CREDIT_REPOSITORY],
  ['outbox', OUTBOX_WRITER],
  ['identity', IDENTITY_FACADE],
  ['people', CREDIT_PEOPLE],
  ['trail', CHANGE_TRAIL],
  ['review', SYSTEM_REQUEST_RECORDER],
];

/** The reverter of the wallet switch (Admin Inbox › System requests, area money). */
const WALLET_STATUS_REVERTER = Symbol('WALLET_STATUS_REVERTER');
/** This module's own registrar for System requests (never exported from the barrel). */
const WALLET_SYSTEM_CHANGES = createSystemChangeRegistrar('wallet');

const dependenciesOf = (values: readonly unknown[]): AdminCreditDependencies =>
  Object.fromEntries(
    PORTS.map(([name], index) => [name, values[index]]),
  ) as unknown as AdminCreditDependencies;

/** Every wallet use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) => new type(gate, dependenciesOf(values)),
  };
}

type CreditListUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminCreditListDependencies) => U;

/** The admin Credit requests list and its export (super list 24) share one dependency object. */
function creditListUseCaseProvider<U>(type: CreditListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ADMIN_CREDIT_LIST_READER,
      CREDIT_PEOPLE,
      CreditApproveProbe,
      CreditSettleProbe,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: AdminCreditListDependencies['unitOfWork'],
      list: AdminCreditListDependencies['list'],
      people: AdminCreditListDependencies['people'],
      approve: CreditApproveProbe,
      settle: CreditSettleProbe,
      sheetWriter: AdminCreditListDependencies['sheetWriter'],
      clock: AdminCreditListDependencies['clock'],
    ) => {
      const [approveKey, settleKey] = CREDIT_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        list,
        people,
        probes: { [approveKey]: approve, [settleKey]: settle },
        sheetWriter,
        clock,
      });
    },
  };
}

/**
 * Wallet (customer wallet package 1, speed mode): the ledger core of platform-issued store
 * credit. Lots, holds, balanced insert-only journals and the cached balance live in the `wallet`
 * schema. Other modules call `WALLET_FACADE` (system callers; no ordering wiring yet); the
 * signed-in customer reads `GET /wallet/me` and `/wallet/me/history`; an admin moves the Market
 * switch (off, active, paused, frozen) at runtime and issues promo credit to customers with
 * maker-checker above the Market's caps (package 2a). Worker jobs expire holds, promo credit and
 * undecided admin credit requests, and check the books every night.
 * No card, bank or Stripe call exists here.
 */
@Module({
  imports: [IdentityModule, ListsModule],
  controllers: [
    AdminWalletController,
    AdminWalletCreditController,
    AdminSettleCreditController,
    AdminWalletLimitsController,
    CustomerWalletController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('wallet'),
    PersistenceModule.auditTrailReaderFor('wallet'),
    PersistenceModule.outboxWriterFor('wallet'),
    registerEvents('wallet', WALLET_EVENTS),
    changeTrailProvider(),
    registerAuditActions('wallet', WALLET_AUDIT_ACTIONS),
    registerPermissions('wallet', WALLET_PERMISSIONS),
    registerLists('wallet', WALLET_LISTS),
    registerStepUpActions('wallet', WALLET_STEP_UP_ACTIONS),
    {
      provide: WALLET_STATUS_REVERTER,
      inject: PORTS.map(([, token]) => token),
      useFactory: (...values: unknown[]) => new WalletStatusReverter(dependenciesOf(values)),
    },
    WALLET_SYSTEM_CHANGES.reverter(
      WALLET_STATUS_SUBJECT_KIND,
      WALLET_REVIEW_AREA,
      WALLET_STATUS_REVERTER,
    ),
    ...walletProviders,
    ...monthEndProviders,
    {
      provide: CREDIT_PEOPLE,
      inject: [IDENTITY_FACADE],
      useFactory: (identity: IdentityFacade) => new IdentityCreditPeople(identity),
    },
    ...[
      GrantCredit,
      ClawBackCredit,
      PlaceHold,
      HoldOwnCredit,
      ReleaseOwnCredit,
      OwnSpendableCredit,
      OwnSpendConfirmLimit,
      CaptureHold,
      ReleaseHold,
      ReturnCredit,
      BalanceOf,
      OwnBalanceOf,
      AdminBalanceOf,
      AdminCustomerCreditsOf,
      AdminCustomersWithCreditOf,
      ExpireWalletCredit,
      ReconcileWallet,
      CompareWalletBooks,
      ViewMyWallet,
      ViewMyHistory,
      ViewWalletSettings,
      ViewWalletSettingsHistory,
      SetWalletStatus,
      IssueAdminCredit,
      ApproveAdminCredit,
      RejectAdminCredit,
      ViewCustomerHistory,
      ExpireAdminCreditRequests,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    ...[ListAdminCreditRequests, ExportAdminCreditRequests].map((type) =>
      creditListUseCaseProvider(type as CreditListUseCaseClass<unknown>),
    ),
    // The wallet's numbers as admin settings (commission, payouts and money settings, PR 6).
    ...[
      ViewWalletLimits,
      ViewWalletLimitHistory,
      ChangeWalletLimit,
      ApproveWalletLimit,
      CancelWalletLimit,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        WALLET_LIMIT_REPOSITORY,
        WALLET_ADMINS,
        ...PORTS.map(([, token]) => token),
      ],
      useFactory: (
        gate: UseCaseGate,
        repository: WalletLimitRepository,
        admins: WalletAdmins,
        ...values: unknown[]
      ) =>
        new type(
          gate,
          walletLimitDependencies({
            ...dependenciesOf(values),
            repository,
            namesOf: (context, ids) => admins.namesOf(context, ids),
            settledAdmins: (context) => admins.settled(context),
          }),
        ),
    })),
    {
      provide: AnnounceWalletLimits,
      inject: [USE_CASE_GATE, WALLET_LIMIT_REPOSITORY, ...PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, repository: WalletLimitRepository, ...values: unknown[]) =>
        new AnnounceWalletLimits(gate, { ...dependenciesOf(values), repository }),
    },
    ...[
      SettleCredit,
      ApproveSettlement,
      RejectSettlement,
      ExpireSettlements,
      TakeBackCredit,
      ViewTakeBack,
      ViewCustomerWallet,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, CREDIT_SETTLEMENT_REPOSITORY, ...PORTS.map(([, token]) => token)],
      useFactory: (
        gate: UseCaseGate,
        settlements: CreditSettlementRepository,
        ...values: unknown[]
      ) => new type(gate, { ...dependenciesOf(values), settlements }),
    })),
    {
      provide: ListWaitingSettlements,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        CREDIT_SETTLEMENT_REPOSITORY,
        ADMIN_CREDIT_LIST_READER,
        CREDIT_PEOPLE,
        CreditApproveProbe,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        settlements: CreditSettlementRepository,
        credits: WaitingSettlementsDependencies['credits'],
        people: WaitingSettlementsDependencies['people'],
        approve: CreditApproveProbe,
        clock: WaitingSettlementsDependencies['clock'],
      ) => {
        const [approveKey] = CREDIT_ROW_KEYS;
        const probes = { [approveKey]: approve };
        return new ListWaitingSettlements(gate, {
          unitOfWork,
          settlements,
          credits,
          people,
          probes,
          clock,
        });
      },
    },
    ...[SettledCreditOf, LastSettledAt].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CREDIT_SETTLEMENT_REPOSITORY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        settlements: CreditSettlementRepository,
      ) => new type(gate, { unitOfWork, settlements }),
    })),
    {
      provide: TakenBackCreditOf,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CREDIT_SETTLEMENT_REPOSITORY, WALLET_REPOSITORY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        settlements: CreditSettlementRepository,
        wallet: WalletRepository,
      ) => new TakenBackCreditOf(gate, { unitOfWork, settlements, wallet }),
    },
    {
      provide: TakenBackOfGrant,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CREDIT_SETTLEMENT_REPOSITORY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        settlements: CreditSettlementRepository,
      ) => new TakenBackOfGrant(gate, { unitOfWork, settlements }),
    },
    {
      provide: WALLET_SETTLEMENT_FACADE,
      inject: [SettledCreditOf, LastSettledAt, TakenBackCreditOf, TakenBackOfGrant],
      useFactory: (
        settled: SettledCreditOf,
        last: LastSettledAt,
        takenBack: TakenBackCreditOf,
        ofGrant: TakenBackOfGrant,
      ) => new WalletSettlementFacadeImplementation(settled, last, takenBack, ofGrant),
    },
    {
      provide: ViewCreditSummary,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ADMIN_CREDIT_LIST_READER, WALLET_POLICY, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        list: AdminCreditListDependencies['list'],
        policy: AdminCreditDependencies['policy'],
        clock: AdminCreditListDependencies['clock'],
      ) => new ViewCreditSummary(gate, { unitOfWork, list, policy, clock }),
    },
    {
      provide: CreditSettleProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new CreditSettleProbe(gate),
    },
    {
      provide: CreditApproveProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new CreditApproveProbe(gate),
    },
    {
      provide: WALLET_FACADE,
      inject: [
        GrantCredit,
        PlaceHold,
        CaptureHold,
        ReleaseHold,
        BalanceOf,
        OwnBalanceOf,
        AdminBalanceOf,
        ClawBackCredit,
        AdminCustomerCreditsOf,
        AdminCustomersWithCreditOf,
        ReturnCredit,
        HoldOwnCredit,
        ReleaseOwnCredit,
        OwnSpendableCredit,
        OwnCreditMovements,
        OwnPromoCreditSpent,
        OwnSpendConfirmLimit,
      ],
      useFactory: (
        grant: GrantCredit,
        place: PlaceHold,
        capture: CaptureHold,
        release: ReleaseHold,
        balance: BalanceOf,
        ownBalance: OwnBalanceOf,
        adminBalance: AdminBalanceOf,
        clawBack: ClawBackCredit,
        customerCredits: AdminCustomerCreditsOf,
        withCredit: AdminCustomersWithCreditOf,
        giveBack: ReturnCredit,
        holdOwn: HoldOwnCredit,
        releaseOwn: ReleaseOwnCredit,
        ownSpendable: OwnSpendableCredit,
        movements: OwnCreditMovements,
        promoSpent: OwnPromoCreditSpent,
        confirmLimit: OwnSpendConfirmLimit,
      ) =>
        new WalletFacadeImplementation(
          grant,
          place,
          capture,
          release,
          balance,
          ownBalance,
          adminBalance,
          clawBack,
          customerCredits,
          withCredit,
          giveBack,
          holdOwn,
          releaseOwn,
          ownSpendable,
          movements,
          promoSpent,
          confirmLimit,
        ),
    },
    // Marketing plan PR 3.9: what the Rewards page says of the buyer's own credit.
    ...[OwnCreditMovements, OwnPromoCreditSpent].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        MARKET_SETTING_REPOSITORY,
        WALLET_POLICY,
        OWN_CREDIT_READER,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: OwnCreditDependencies['unitOfWork'],
        settings: OwnCreditDependencies['settings'],
        policy: OwnCreditDependencies['policy'],
        credit: OwnCreditDependencies['credit'],
      ) => new type(gate, { unitOfWork, settings, policy, credit }),
    })),
    // Net revenue PR 1.2: reporting's system reads of the credits admins gave.
    ...[AdminCreditsByIdQuery, AdminCreditsGivenQuery].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ADMIN_CREDIT_REPORT_READER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, reader: AdminCreditReportReader) =>
        new type(gate, { unitOfWork, reader }),
    })),
    ...[PointsCreditsByIdQuery, PointsCreditsGivenQuery].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, POINTS_CREDIT_READER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, reader: PointsCreditReader) =>
        new type(gate, { unitOfWork, reader }),
    })),
    {
      provide: PointsCreditCostQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, POINTS_CREDIT_READER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, credits: PointsCreditReader) =>
        new PointsCreditCostQuery(gate, { unitOfWork, credits }),
    },
    {
      provide: WALLET_REPORTING_FACADE,
      inject: [
        AdminCreditsByIdQuery,
        AdminCreditsGivenQuery,
        PointsCreditCostQuery,
        PointsCreditsByIdQuery,
        PointsCreditsGivenQuery,
      ],
      useFactory: (
        byId: AdminCreditsByIdQuery,
        given: AdminCreditsGivenQuery,
        points: PointsCreditCostQuery,
        pointsById: PointsCreditsByIdQuery,
        pointsGiven: PointsCreditsGivenQuery,
      ) => new WalletReportingFacadeImplementation(byId, given, points, pointsById, pointsGiven),
    },
    registerJobsFrom(
      'wallet',
      [
        ExpireWalletCredit,
        ExpireAdminCreditRequests,
        ExpireSettlements,
        ReconcileWallet,
        AnnounceWalletLimits,
      ],
      (
        expire: ExpireWalletCredit,
        expireRequests: ExpireAdminCreditRequests,
        expireSettlements: ExpireSettlements,
        reconcile: ReconcileWallet,
        announce: AnnounceWalletLimits,
      ) => [
        expireWalletCreditJob(expire),
        expireAdminCreditRequestsJob(expireRequests),
        expireSettlementsJob(expireSettlements),
        reconcileWalletJob(reconcile),
        announceWalletLimitsJob(announce),
      ],
    ),
    {
      provide: CountCreditRequests,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, WALLET_WORK_QUEUE_COUNT_READER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, counts: WalletWorkQueueCountReader) =>
        new CountCreditRequests(gate, { unitOfWork, counts }),
    },
    // Accounting 1.4: commission-payouts' nightly money checks read the credit books here.
    {
      provide: WALLET_MONEY_CHECK_FACADE,
      inject: [CompareWalletBooks],
      useFactory: (compare: CompareWalletBooks): WalletMoneyCheckFacade => ({
        compareBooks: (context, request) => compare.execute(context, request),
      }),
    },
    {
      provide: WALLET_WORK_QUEUE_FACADE,
      inject: [CountCreditRequests],
      useFactory: (count: CountCreditRequests) => new WalletWorkQueueFacadeImplementation(count),
    },
  ],
  exports: [
    WALLET_MONTH_END_FACADE,
    WALLET_MONEY_CHECK_FACADE,
    WALLET_WORK_QUEUE_FACADE,
    WALLET_FACADE,
    WALLET_REPORTING_FACADE,
    WALLET_SETTLEMENT_FACADE,
  ],
})
export class WalletModule {}
