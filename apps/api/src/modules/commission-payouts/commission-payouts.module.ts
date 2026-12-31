import { CountMoneyDifferences } from './application/use-cases/count-money-differences.use-case';
import { CountFailedPayouts } from './application/use-cases/count-failed-payouts.use-case';
import { TaxModule } from '../tax';
import { SettingsModule } from '../settings';
import type { CommissionDocumentDependencies } from './application/commission-document-flow';
import type { CommissionDocumentReadDependencies } from './application/commission-document-read-flow';
import {
  COMMISSION_DOCUMENT_CIPHER,
  COMMISSION_DOCUMENT_GATE,
  COMMISSION_DOCUMENT_PEOPLE,
  COMMISSION_DOCUMENT_TASKS,
  COMMISSION_DOCUMENTS,
  COMMISSION_POSTINGS,
  COMMISSION_RETURNED_RULE,
  SELLER_IDENTITY_ACCESS,
} from './application/ports/commission-documents';
import { IssueCommissionInvoices } from './application/use-cases/issue-commission-invoices.use-case';
import { IssueCommissionNotes } from './application/use-cases/issue-commission-notes.use-case';
import { ViewCommissionInvoice } from './application/use-cases/view-commission-invoice.use-case';
import { ViewOwnCommissionInvoice } from './application/use-cases/view-own-commission-invoice.use-case';
import {
  AdminCommissionInvoicesController,
  SellerCommissionInvoicesController,
} from './presentation/commission-invoices.controller';
import {
  issueCommissionInvoicesJob,
  issueCommissionNotesJob,
} from './presentation/jobs/commission-document-jobs';
import { CountPayoutsToApprove } from './application/use-cases/count-payouts-to-approve.use-case';
import { CountPayoutHolds } from './application/use-cases/count-payout-holds.use-case';
import { CountDisputesDue } from './application/use-cases/count-disputes-due.use-case';
import {
  MONEY_TO_SELLERS_READER,
  type MoneyToSellersReader,
} from './application/ports/money-to-sellers.reader';
import { ViewMoneyToSellers } from './application/use-cases/view-money-to-sellers.use-case';
import { CountDisputesOpened } from './application/use-cases/count-disputes-opened.use-case';
import { CountSellerDisputesNeedingReply } from './application/use-cases/count-seller-disputes-needing-reply.use-case';
import { CountSellerPayoutHolds } from './application/use-cases/count-seller-payout-holds.use-case';
import {
  COMMISSION_PAYOUTS_WORK_QUEUE_COUNT_READER,
  type CommissionPayoutsWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { CommissionPayoutsWorkQueueFacadeImplementation } from './presentation/commission-payouts-work-queue.facade';
import { COMMISSION_PAYOUTS_WORK_QUEUE_FACADE } from './contracts/commission-payouts-work-queue.facade';
import { COMMISSION_PAYOUTS_REPORTING_FACADE } from './contracts/commission-payouts-reporting.facade';
import { COMMISSION_PAYOUTS_MONTH_END_FACADE } from './contracts/month-end.contract';
import {
  LEDGER_REPORT_READER,
  type LedgerReportReader,
} from './application/ports/ledger-report.reader';
import { DeliveryCreditsQuery } from './application/use-cases/delivery-credits.use-case';
import { LedgerNetRevenueEntriesQuery } from './application/use-cases/ledger-net-revenue-entries.use-case';
import { ReleasedSalesOf } from './application/use-cases/released-sales.use-case';
import {
  RELEASED_SALES_READER,
  type ReleasedSalesReader,
} from './application/ports/released-sales.reader';
import {
  COMMISSION_PAYOUTS_RELEASED_SALES_FACADE,
  type CommissionPayoutsReleasedSalesFacade,
} from './contracts/commission-payouts-released-sales.facade';
import { LedgerReportEntriesQuery } from './application/use-cases/ledger-report-entries.use-case';
import { CommissionRewardCostQuery } from './application/use-cases/commission-reward-cost.use-case';
import { LedgerEntriesRecordedQuery } from './application/use-cases/ledger-entries-recorded.use-case';
import { CommissionPayoutsReportingFacadeImplementation } from './presentation/commission-payouts-reporting.facade';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  AUTHORISATION_CHECK,
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { COMMISSION_PAYOUTS_STEP_UP_ACTIONS } from './contracts/step-up';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { SECURITY_EVENTS } from '../../platform/security-events/security-events';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { IdentityModule } from '../identity';
import { SellersModule } from '../sellers';
import type { CommissionPayoutsDependencies } from './application/commission-payouts-dependencies';
import type { DisputeDependencies } from './application/dispute-dependencies';
import type {
  MoneyBooksDependencies,
  MoneyCheckDependencies,
  PayoutDependencies,
} from './application/payout-dependencies';
import { COMMISSION_TAX_RULES } from './application/ports/commission-tax';
import { PAYOUT_CURSOR_REPOSITORY } from './application/ports/payout-cursor.repository';
import { PAYOUT_FUNDING_REPOSITORY } from './application/ports/payout-funding.repository';
import {
  PAYMENTS_PAYOUTS,
  PAYOUT_POLICY,
  PAYOUT_PREREQUISITES,
  SELLER_PAYOUT_ACCESS,
  type SellerPayoutAccess,
} from './application/ports/payout-gateways';
import { PAYOUT_REPOSITORY } from './application/ports/payout.repository';
import { ApplyTransferChange } from './application/use-cases/apply-transfer-change.use-case';
import { ApprovePayout } from './application/use-cases/approve-payout.use-case';
import { ListOwnPayoutHolds } from './application/use-cases/list-own-payout-holds.use-case';
import { ListOwnPayouts } from './application/use-cases/list-own-payouts.use-case';
import { ListPayouts } from './application/use-cases/list-payouts.use-case';
import { ExportPayouts } from './application/use-cases/export-payouts.use-case';
import { PayoutApproveProbe } from './application/use-cases/payout-approve-probe.use-case';
import { PayoutHoldPlaceProbe } from './application/use-cases/payout-hold-place-probe.use-case';
import { PayoutHoldReleaseProbe } from './application/use-cases/payout-hold-release-probe.use-case';
import { ADMIN_PAYOUT_LIST_READER } from './application/ports/admin-payout-list.reader';
import { STORE_NAME_SEARCH } from './application/ports/store-name-search';
import {
  PAYOUT_ROW_KEYS,
  type AdminPayoutListDependencies,
} from './application/admin-payout-list-flow';
import { SHEET_WRITER } from '../../platform/list-export';
import { CheckBooks } from './application/use-cases/check-books.use-case';
import { CheckMoney } from './application/use-cases/check-money.use-case';
import { MONEY_CHECK_REPOSITORY } from './application/ports/money-check.repository';
import { CREDIT_BOOKS, MONEY_BOOKS_READER } from './application/ports/money-books';
import { MONEY_CHECK_SOURCE } from './application/ports/money-check-source';
import { LateBoundCreditBooks } from './infrastructure/late-bound-credit-books';
import { LateBoundMoneyCheckSource } from './infrastructure/late-bound-money-check-source';
import { ReconcileInstructions } from './application/use-cases/reconcile-instructions.use-case';
import { RunPayouts } from './application/use-cases/run-payouts.use-case';
import { ViewNextPayout } from './application/use-cases/view-next-payout.use-case';
import {
  OWED_TO_SELLERS_READER,
  type OwedToSellersReader,
} from './application/ports/owed-to-sellers.reader';
import { ViewOwedToSellers } from './application/use-cases/view-owed-to-sellers.use-case';
import { AdminAccountingOverviewController } from './presentation/accounting-overview.controller';
import { ViewPayoutFunding } from './application/use-cases/view-payout-funding.use-case';
import { ViewPayout } from './application/use-cases/view-payout.use-case';
import { ListPayoutOrders } from './application/use-cases/list-payout-orders.use-case';
import { ExportPayoutOrders } from './application/use-cases/export-payout-orders.use-case';
import { ExportPayoutStatement } from './application/use-cases/export-payout-statement.use-case';
import { ViewOwnPayout } from './application/use-cases/view-own-payout.use-case';
import { ListOwnPayoutOrders } from './application/use-cases/list-own-payout-orders.use-case';
import { ExportOwnPayoutOrders } from './application/use-cases/export-own-payout-orders.use-case';
import { ExportOwnPayoutStatement } from './application/use-cases/export-own-payout-statement.use-case';
import { PAYOUT_ORDER_READER } from './application/ports/payout-order.reader';
import type { PayoutOrdersDependencies } from './application/payout-orders-flow';
import { LateBoundPaymentsPayouts } from './infrastructure/late-bound-payments-payouts';
import {
  AdminPayoutFundingController,
  AdminPayoutsController,
  SellerPayoutsController,
} from './presentation/payout.controller';
import {
  AdminPayoutOrdersController,
  SellerPayoutOrdersController,
} from './presentation/payout-orders.controller';
import {
  checkBooksJob,
  checkMoneyJob,
  payoutRunJob,
  reconcileInstructionsJob,
} from './presentation/jobs/payout-jobs';
import { DISPUTE_SOURCE, ORDER_PAYMENT_LOOKUP } from './application/ports/dispute-source';
import { DISPUTE_CASE_SOURCES } from './application/ports/dispute-case-sources';
import { DISPUTE_CASE_WORK_REPOSITORY } from './application/ports/dispute-case-work.repository';
import { DISPUTE_REPOSITORY } from './application/ports/dispute.repository';
import { ADMIN_NAMES } from './application/ports/admin-names';
import { ORDER_LABELS } from './application/ports/order-labels';
import { PROVIDER_MODE } from './application/ports/provider-mode';
import { LateBoundOrderLabels } from './infrastructure/late-bound-order-labels';
import type { HeldMoneyDependencies } from './application/held-money-flow';
import { HELD_MONEY_READER } from './application/ports/held-money.reader';
import { PAYOUT_ACCOUNT_STATES } from './application/ports/payout-account-states';
import { ExportHeldMoney } from './application/use-cases/export-held-money.use-case';
import { ListHeldMoney } from './application/use-cases/list-held-money.use-case';
import { LateBoundPayoutAccountStates } from './infrastructure/late-bound-payout-account-states';
import { AdminHeldMoneyController } from './presentation/held-money.controller';
import { SELLER_NAMES, type SellerNames } from './application/ports/seller-names';
import { DecideDispute } from './application/use-cases/decide-dispute.use-case';
import { ListDisputes } from './application/use-cases/list-disputes.use-case';
import { ExportDisputes } from './application/use-cases/export-disputes.use-case';
import { DisputeAttributeProbe } from './application/use-cases/dispute-attribute-probe.use-case';
import { ViewMoneyChecks } from './application/use-cases/view-money-checks.use-case';
import { ListMoneyDifferences } from './application/use-cases/list-money-differences.use-case';
import { ExportMoneyDifferences } from './application/use-cases/export-money-differences.use-case';
import { ViewMoneyDifference } from './application/use-cases/view-money-difference.use-case';
import { CloseMoneyDifference } from './application/use-cases/close-money-difference.use-case';
import { MoneyCheckCloseProbe } from './application/use-cases/money-check-close-probe.use-case';
import { ADMIN_MONEY_CHECK_READER } from './application/ports/admin-money-check.reader';
import type { AdminMoneyCheckDependencies } from './application/admin-money-check-flow';
import { AdminMoneyChecksController } from './presentation/money-check.controller';
import { COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE } from './contracts/permissions';
import { ADMIN_DISPUTE_LIST_READER } from './application/ports/admin-dispute-list.reader';
import {
  DISPUTE_ROW_KEYS,
  type AdminDisputeListDependencies,
} from './application/admin-dispute-list-flow';
import { ListOwnDisputes } from './application/use-cases/list-own-disputes.use-case';
import { SyncDispute } from './application/use-cases/sync-dispute.use-case';
import { ViewDispute } from './application/use-cases/view-dispute.use-case';
import { COMMISSION_PAYOUTS_EVENTS } from './domain/events';
import {
  LateBoundDisputeSource,
  LateBoundOrderPaymentLookup,
} from './infrastructure/late-bound-dispute-ports';
import {
  AdminDisputesController,
  SellerDisputesController,
} from './presentation/dispute.controller';
import { AdminDisputeCasesController } from './presentation/dispute-case.controller';
import { PAYOUT_TERMS_RESOLVER } from './application/payout-terms-resolver';
import {
  MARKET_COMMISSION_READER,
  type MarketCommissionReader,
} from './application/market-commission-reader';
import type { MarketCommissionDependencies } from './application/market-commission-flow';
import type { AnnouncementDependencies } from './application/market-commission-announcements';
import {
  COMMISSION_PREVIEW_READER,
  MARKET_COMMISSION_REPOSITORY,
} from './application/ports/market-commission.repository';
import { SAFETY_LIMITS } from './application/ports/safety-limits';
import type { CategoryDifferenceDependencies } from './application/category-difference-flow';
import { CATEGORY_DIFFERENCE_REPOSITORY } from './application/ports/category-difference.repository';
import { COMMISSION_CATEGORIES } from './application/ports/commission-categories';
import { ViewCategoryDifferences } from './application/use-cases/view-category-differences.use-case';
import { PreviewCategoryDifference } from './application/use-cases/preview-category-difference.use-case';
import { ScheduleCategoryDifference } from './application/use-cases/schedule-category-difference.use-case';
import { CancelCategoryDifference } from './application/use-cases/cancel-category-difference.use-case';
import { AdminCategoryDifferenceController } from './presentation/category-difference.controller';
import { CatalogModule } from '../catalog';
import { ViewMarketCommission } from './application/use-cases/view-market-commission.use-case';
import { PreviewMarketCommission } from './application/use-cases/preview-market-commission.use-case';
import { ScheduleMarketCommission } from './application/use-cases/schedule-market-commission.use-case';
import { CancelMarketCommission } from './application/use-cases/cancel-market-commission.use-case';
import { RecordMarketCommissionStarts } from './application/use-cases/record-market-commission-starts.use-case';
import { FollowCategoryMoves } from './application/use-cases/follow-category-moves.use-case';
import { OFFER_CATEGORY_REPOSITORY } from './application/ports/offer-category.repository';
import { categoryMovesJob } from './presentation/jobs/category-moves.job';
import { DueCommissionAnnouncements } from './application/use-cases/due-commission-announcements.use-case';
import { UntouchedSellers } from './application/use-cases/untouched-sellers.use-case';
import { PreviewSellerSetting } from './application/use-cases/preview-seller-setting.use-case';
import { ScheduleSellerSetting } from './application/use-cases/schedule-seller-setting.use-case';
import { CancelSellerSetting } from './application/use-cases/cancel-seller-setting.use-case';
import { PreviewSellerRate } from './application/use-cases/preview-seller-rate.use-case';
import { ScheduleSellerRate } from './application/use-cases/schedule-seller-rate.use-case';
import { CancelSellerRate } from './application/use-cases/cancel-seller-rate.use-case';
import {
  COMMISSION_ANNOUNCEMENTS_FACADE,
  type CommissionAnnouncementsFacade,
} from './contracts/commission-announcements.facade';
import { AdminMarketCommissionController } from './presentation/market-commission.controller';
import { marketCommissionStartsJob } from './presentation/jobs/market-commission-starts.job';
import { generalRateFacade } from './infrastructure/general-rate-facade';
import { ownRatesFacade } from './infrastructure/own-rates-facade';
import { ListOwnRates } from './application/use-cases/list-own-rates.use-case';
import { ViewGeneralCommissionRate } from './application/use-cases/view-general-commission-rate.use-case';
import {
  COMMISSION_POLICY,
  type CommissionPolicy,
  type CommissionRewardTax,
} from './application/ports/commission-policy';
import { ELIGIBILITY_ANCHOR_REPOSITORY } from './application/ports/eligibility-anchor.repository';
import { PAYOUT_HOLD_REPOSITORY } from './application/ports/payout-hold.repository';
import { SELLER_SETTING_REPOSITORY } from './application/ports/seller-setting.repository';
import { PAYOUT_TERMS_POLICY } from './application/ports/payout-terms-policy';
import { LEDGER_REPOSITORY } from './application/ports/ledger.repository';
import { SELLER_DIRECTORY } from './application/ports/seller-directory';
import { GrantCommissionRewards } from './application/use-cases/grant-commission-rewards.use-case';
import { CloseCommissionRewards } from './application/use-cases/close-commission-rewards.use-case';
import { HoldCommissionRewards } from './application/use-cases/hold-commission-rewards.use-case';
import { ViewOwnCommissionRewards } from './application/use-cases/view-own-commission-rewards.use-case';
import { StaleRewardHolds } from './application/use-cases/stale-reward-holds.use-case';
import { SettleRewardHolds } from './application/use-cases/settle-reward-holds.use-case';
import { ReleaseCancelledRewards } from './application/use-cases/release-cancelled-rewards.use-case';
import { COMMISSION_REWARD_REPOSITORY } from './application/ports/commission-reward.repository';
import {
  COMMISSION_PAYOUTS_REWARDS_FACADE,
  type CommissionPayoutsRewardsFacade,
} from './contracts/commission-payouts-rewards.facade';
import { CommissionRates } from './application/use-cases/commission-rates.use-case';
import { OwnCommissionOn } from './application/use-cases/own-commission-on.use-case';
import { ListSellerPayoutHolds } from './application/use-cases/list-seller-payout-holds.use-case';
import { NoteSellerReinstated } from './application/use-cases/note-seller-reinstated.use-case';
import { PlacePayoutHold } from './application/use-cases/place-payout-hold.use-case';
import { PlacePayoutReportHold } from './application/use-cases/place-payout-report-hold.use-case';
import { PlacePayoutReviewHold } from './application/use-cases/place-payout-review-hold.use-case';
import { PlaceSellerSuspendedHold } from './application/use-cases/place-seller-suspended-hold.use-case';
import { RecordRefund } from './application/use-cases/record-refund.use-case';
import { SellerOrderReleaseQuery } from './application/use-cases/seller-order-release.use-case';
import { SellerOrdersLostToDisputes } from './application/use-cases/seller-orders-lost-to-disputes.use-case';
import { SellerLostDisputes } from './application/use-cases/seller-lost-disputes.use-case';
import { RecordSellerOrderDelivered } from './application/use-cases/record-seller-order-delivered.use-case';
import { RecordSellerOrderPaid } from './application/use-cases/record-seller-order-paid.use-case';
import { RecordSellerCashback } from './application/use-cases/record-seller-cashback.use-case';
import { RecordSellerCashbackReturn } from './application/use-cases/record-seller-cashback-return.use-case';
import { RecordSellerPoints } from './application/use-cases/record-seller-points.use-case';
import { SellerOrderPayoutAnchorQuery } from './application/use-cases/seller-order-payout-anchor.use-case';
import { ReleasePayoutHold } from './application/use-cases/release-payout-hold.use-case';
import { ViewCommissionRate } from './application/use-cases/view-commission-rate.use-case';
import { ViewSellerPayoutTerms } from './application/use-cases/view-seller-payout-terms.use-case';
import { ViewOwnExclusiveCommission } from './application/use-cases/view-own-exclusive-commission.use-case';
import { ViewOwnLedger } from './application/use-cases/view-own-ledger.use-case';
import { ViewMarketLedger } from './application/use-cases/view-market-ledger.use-case';
import { ExportMarketLedger } from './application/use-cases/export-market-ledger.use-case';
import type { MarketLedgerDependencies } from './application/market-ledger-flow';
import { MARKET_LEDGER_READER } from './application/ports/market-ledger.reader';
import { ViewSellerLedger } from './application/use-cases/view-seller-ledger.use-case';
import { ExportSellerLedger } from './application/use-cases/export-seller-ledger.use-case';
import { ExportOwnPayouts } from './application/use-cases/export-own-payouts.use-case';
import type { OwnPayoutListDependencies } from './application/own-payout-list-flow';
import { ExportSellerPayoutHolds } from './application/use-cases/export-seller-payout-holds.use-case';
import { SELLER_PAGE_LIST_READER } from './application/ports/seller-page-list.reader';
import {
  HOLD_ROW_KEYS,
  type SellerPageListDependencies,
} from './application/seller-page-lists-flow';
import {
  COMMISSION_PAYOUTS_FACADE,
  COMMISSION_PAYOUTS_OWN_RATES_FACADE,
  COMMISSION_PAYOUTS_GENERAL_RATE_FACADE,
  COMMISSION_PAYOUTS_PERMISSIONS,
} from './contracts';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from './domain/audit';
import { disputeCaseProviders } from './infrastructure/dispute-case-providers';
import { commissionPayoutsProviders } from './infrastructure/commission-payouts-providers';
import { monthEndProviders } from './infrastructure/month-end-providers';
import {
  AdminCommissionController,
  AdminLedgerController,
  SellerLedgerController,
} from './presentation/commission-payouts.controller';
import { SellerExclusiveCommissionController } from './presentation/exclusive-commission.controller';
import { AdminPayoutHoldsController } from './presentation/payout-holds.controller';
import { AdminPayoutTermsController } from './presentation/payout-terms.controller';
import { AdminSellerRateController } from './presentation/seller-rate.controller';
import { payoutReportSubscriptions } from './presentation/subscribers/payout-report.subscriptions';
import { payoutReviewSubscriptions } from './presentation/subscribers/payout-review.subscriptions';
import { sellerAccessSubscriptions } from './presentation/subscribers/seller-access.subscriptions';
import { CommissionPayoutsFacadeImplementation } from './presentation/commission-payouts.facade';
import { createSystemChangeRegistrar, SYSTEM_REQUEST_RECORDER } from '../system-requests';
import {
  COMMISSION_RATE_SUBJECT_KIND,
  MONEY_REVIEW_AREA,
  PAYOUT_TERMS_SUBJECT_KIND,
} from './application/money-review';
import { SellerSettingReverter } from './application/money-reverters';
import { COMMISSION_RATE_SCOPE, PAYOUT_TERMS_SCOPE } from './application/seller-setting-scope';
import { ListsModule, registerLists } from '../lists';
import { COMMISSION_PAYOUTS_LISTS } from './application/saved-filters/list-definitions';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: CommissionPayoutsDependencies) => U;

const PORTS: readonly [keyof CommissionPayoutsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['ledger', LEDGER_REPOSITORY],
  ['documents', COMMISSION_DOCUMENT_TASKS],
  ['rewards', COMMISSION_REWARD_REPOSITORY],
  ['policy', COMMISSION_POLICY],
  ['marketCommission', MARKET_COMMISSION_READER],
  ['categories', COMMISSION_CATEGORIES],
  ['offerCategories', OFFER_CATEGORY_REPOSITORY],
  ['commissionTax', COMMISSION_TAX_RULES],
  ['sellerSettings', SELLER_SETTING_REPOSITORY],
  ['terms', PAYOUT_TERMS_RESOLVER],
  ['anchors', ELIGIBILITY_ANCHOR_REPOSITORY],
  ['holds', PAYOUT_HOLD_REPOSITORY],
  ['disputes', DISPUTE_REPOSITORY],
  ['sellers', SELLER_DIRECTORY],
  ['names', ADMIN_NAMES],
  ['cursors', PAYOUT_CURSOR_REPOSITORY],
  ['outbox', OUTBOX_WRITER],
  ['authorisation', AUTHORISATION_CHECK],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['review', SYSTEM_REQUEST_RECORDER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The reverters of area money (Admin Inbox › System requests), registered below. */
const COMMISSION_RATE_REVERTER = Symbol('COMMISSION_RATE_REVERTER');
const PAYOUT_TERMS_REVERTER = Symbol('PAYOUT_TERMS_REVERTER');
/** This module's own registrar for System requests (never exported from the barrel). */
const COMMISSION_PAYOUTS_SYSTEM_CHANGES = createSystemChangeRegistrar('commission-payouts');

const dependenciesOf = (values: readonly unknown[]): CommissionPayoutsDependencies =>
  Object.fromEntries(
    PORTS.map(([name], index) => [name, values[index]]),
  ) as unknown as CommissionPayoutsDependencies;

type DisputeUseCaseClass<U> = new (gate: UseCaseGate, deps: DisputeDependencies) => U;

/** The ports of the dispute use cases (package 8b); the dependency object is built the same way. */
const DISPUTE_PORTS: readonly [keyof DisputeDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['disputes', DISPUTE_REPOSITORY],
  ['ledger', LEDGER_REPOSITORY],
  ['holds', PAYOUT_HOLD_REPOSITORY],
  ['cursors', PAYOUT_CURSOR_REPOSITORY],
  ['source', DISPUTE_SOURCE],
  ['orders', ORDER_PAYMENT_LOOKUP],
  ['sellerNames', SELLER_NAMES],
  ['orderLabels', ORDER_LABELS],
  ['adminNames', ADMIN_NAMES],
  ['marketCommission', MARKET_COMMISSION_READER],
  ['providerMode', PROVIDER_MODE],
  ['access', SELLER_PAYOUT_ACCESS],
  ['outbox', OUTBOX_WRITER],
  ['securityEvents', SECURITY_EVENTS],
  ['authorisation', AUTHORISATION_CHECK],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

type PayoutUseCaseClass<U> = new (gate: UseCaseGate, deps: PayoutDependencies) => U;

/** The ports of the payout use cases (package 6d); the dependency object is built the same way. */
const PAYOUT_PORTS: readonly [keyof PayoutDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['payouts', PAYOUT_REPOSITORY],
  ['cursors', PAYOUT_CURSOR_REPOSITORY],
  ['funding', PAYOUT_FUNDING_REPOSITORY],
  ['ledger', LEDGER_REPOSITORY],
  ['documents', COMMISSION_DOCUMENT_TASKS],
  ['anchors', ELIGIBILITY_ANCHOR_REPOSITORY],
  ['holds', PAYOUT_HOLD_REPOSITORY],
  ['terms', PAYOUT_TERMS_RESOLVER],
  ['policy', COMMISSION_POLICY],
  ['payoutPolicy', PAYOUT_POLICY],
  ['access', SELLER_PAYOUT_ACCESS],
  ['prerequisites', PAYOUT_PREREQUISITES],
  ['payments', PAYMENTS_PAYOUTS],
  ['sellerNames', SELLER_NAMES],
  ['orderLabels', ORDER_LABELS],
  ['adminNames', ADMIN_NAMES],
  ['securityEvents', SECURITY_EVENTS],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

const MONEY_CHECK_PORTS: readonly [keyof MoneyCheckDependencies, InjectionToken][] = [
  ...PAYOUT_PORTS,
  ['moneyChecks', MONEY_CHECK_REPOSITORY],
  ['moneySource', MONEY_CHECK_SOURCE],
];

/** The page Money checks (accounting 1.4). */
const ADMIN_MONEY_CHECK_PORTS: readonly [
  keyof Omit<AdminMoneyCheckDependencies, 'probes'>,
  InjectionToken,
][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['list', ADMIN_MONEY_CHECK_READER],
  ['holds', PAYOUT_HOLD_REPOSITORY],
  ['payoutPolicy', PAYOUT_POLICY],
  ['sellerNames', SELLER_NAMES],
  ['storeSearch', STORE_NAME_SEARCH],
  ['adminNames', ADMIN_NAMES],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['sheetWriter', SHEET_WRITER],
  ['clock', CLOCK],
];

const MONEY_BOOKS_PORTS: readonly [keyof MoneyBooksDependencies, InjectionToken][] = [
  ...MONEY_CHECK_PORTS,
  ['books', MONEY_BOOKS_READER],
  ['credit', CREDIT_BOOKS],
];

function payoutUseCaseProvider<U>(type: PayoutUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PAYOUT_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PAYOUT_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PayoutDependencies,
      ),
  };
}

const HELD_MONEY_PORTS: readonly [keyof HeldMoneyDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['reader', HELD_MONEY_READER],
  ['policy', COMMISSION_POLICY],
  ['terms', PAYOUT_TERMS_RESOLVER],
  ['sellerNames', SELLER_NAMES],
  ['storeSearch', STORE_NAME_SEARCH],
  ['orderLabels', ORDER_LABELS],
  ['accountStates', PAYOUT_ACCOUNT_STATES],
  ['releaseProbe', PayoutHoldReleaseProbe],
  ['sheetWriter', SHEET_WRITER],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
];

type HeldMoneyUseCaseClass<U> = new (gate: UseCaseGate, deps: HeldMoneyDependencies) => U;

/** The admin Held money list and its export (accounting PR 2.2). */
function heldMoneyUseCaseProvider<U>(type: HeldMoneyUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...HELD_MONEY_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          HELD_MONEY_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as HeldMoneyDependencies,
      ),
  };
}

type PayoutListUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminPayoutListDependencies) => U;

/** The admin Payouts list and its export (super list 21) share one dependency object. */
function payoutListUseCaseProvider<U>(type: PayoutListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ADMIN_PAYOUT_LIST_READER,
      SELLER_NAMES,
      STORE_NAME_SEARCH,
      PayoutApproveProbe,
      PayoutHoldPlaceProbe,
      PayoutHoldReleaseProbe,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: AdminPayoutListDependencies['unitOfWork'],
      payouts: AdminPayoutListDependencies['payouts'],
      sellerNames: AdminPayoutListDependencies['sellerNames'],
      storeSearch: AdminPayoutListDependencies['storeSearch'],
      approve: PayoutApproveProbe,
      place: PayoutHoldPlaceProbe,
      release: PayoutHoldReleaseProbe,
      sheetWriter: AdminPayoutListDependencies['sheetWriter'],
      clock: AdminPayoutListDependencies['clock'],
    ) => {
      const [approveKey, placeKey, releaseKey] = PAYOUT_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        payouts,
        sellerNames,
        storeSearch,
        probes: { [approveKey]: approve, [placeKey]: place, [releaseKey]: release },
        sheetWriter,
        clock,
      });
    },
  };
}

type OwnPayoutListUseCaseClass<U> = new (gate: UseCaseGate, deps: OwnPayoutListDependencies) => U;

/** The seller's Earnings payouts list and its export (super list 33). */
function ownPayoutListUseCaseProvider<U>(type: OwnPayoutListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ADMIN_PAYOUT_LIST_READER,
      SELLER_PAYOUT_ACCESS,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: OwnPayoutListDependencies['unitOfWork'],
      payouts: OwnPayoutListDependencies['payouts'],
      access: OwnPayoutListDependencies['access'],
      sheetWriter: OwnPayoutListDependencies['sheetWriter'],
      clock: OwnPayoutListDependencies['clock'],
    ) => new type(gate, { unitOfWork, payouts, access, sheetWriter, clock }),
  };
}

type PayoutOrdersUseCaseClass<U> = new (gate: UseCaseGate, deps: PayoutOrdersDependencies) => U;

const PAYOUT_ORDERS_PORTS: readonly [keyof PayoutOrdersDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['payouts', PAYOUT_REPOSITORY],
  ['entries', PAYOUT_ORDER_READER],
  ['orderLabels', ORDER_LABELS],
  ['sellerNames', SELLER_NAMES],
  ['access', SELLER_PAYOUT_ACCESS],
  ['sheetWriter', SHEET_WRITER],
  ['clock', CLOCK],
];

/** The orders of one payout, their export and the statement, for admins and for the seller. */
function payoutOrdersUseCaseProvider<U>(type: PayoutOrdersUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PAYOUT_ORDERS_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PAYOUT_ORDERS_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PayoutOrdersDependencies,
      ),
  };
}

const COMMISSION_DOCUMENT_PORTS: readonly [keyof CommissionDocumentDependencies, InjectionToken][] =
  [
    ['unitOfWork', UNIT_OF_WORK],
    ['payouts', PAYOUT_REPOSITORY],
    ['cursors', PAYOUT_CURSOR_REPOSITORY],
    ['documents', COMMISSION_DOCUMENTS],
    ['postings', COMMISSION_POSTINGS],
    ['gate', COMMISSION_DOCUMENT_GATE],
    ['rule', COMMISSION_RETURNED_RULE],
    ['people', COMMISSION_DOCUMENT_PEOPLE],
    ['cipher', COMMISSION_DOCUMENT_CIPHER],
    ['access', SELLER_PAYOUT_ACCESS],
    ['ids', ID_GENERATOR],
    ['clock', CLOCK],
  ];
const COMMISSION_DOCUMENT_READ_PORTS: readonly [
  keyof CommissionDocumentReadDependencies,
  InjectionToken,
][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['payouts', PAYOUT_REPOSITORY],
  ['documents', COMMISSION_DOCUMENTS],
  ['cipher', COMMISSION_DOCUMENT_CIPHER],
  ['identity', SELLER_IDENTITY_ACCESS],
  ['orderLabels', ORDER_LABELS],
];

/** Mondapac's commission invoices (tax 3.5): issuing them, and reading one. */
function commissionDocumentUseCaseProvider<D, U>(
  type: new (gate: UseCaseGate, deps: D) => U,
  ports: readonly [keyof D, InjectionToken][],
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...ports.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, Object.fromEntries(ports.map(([name], index) => [name, values[index]])) as D),
  };
}

type DisputeListUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminDisputeListDependencies) => U;

/** The admin Disputes list and its export (super list 23) share one dependency object. */
function disputeListUseCaseProvider<U>(type: DisputeListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ADMIN_DISPUTE_LIST_READER,
      DISPUTE_REPOSITORY,
      ORDER_LABELS,
      DISPUTE_CASE_WORK_REPOSITORY,
      ADMIN_NAMES,
      SELLER_NAMES,
      STORE_NAME_SEARCH,
      DisputeAttributeProbe,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: AdminDisputeListDependencies['unitOfWork'],
      list: AdminDisputeListDependencies['list'],
      disputes: AdminDisputeListDependencies['disputes'],
      orderLabels: AdminDisputeListDependencies['orderLabels'],
      work: AdminDisputeListDependencies['work'],
      adminNames: AdminDisputeListDependencies['adminNames'],
      sellerNames: AdminDisputeListDependencies['sellerNames'],
      storeSearch: AdminDisputeListDependencies['storeSearch'],
      attribute: DisputeAttributeProbe,
      sheetWriter: AdminDisputeListDependencies['sheetWriter'],
      clock: AdminDisputeListDependencies['clock'],
    ) => {
      const [attributeKey] = DISPUTE_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        list,
        disputes,
        orderLabels,
        work,
        adminNames,
        sellerNames,
        storeSearch,
        probes: { [attributeKey]: attribute },
        sheetWriter,
        clock,
      });
    },
  };
}

type SellerPageListUseCaseClass<U> = new (gate: UseCaseGate, deps: SellerPageListDependencies) => U;

/** The seller page's ledger and holds lists and their exports (super lists 27 and 28). */
function sellerPageListUseCaseProvider<U>(type: SellerPageListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      LEDGER_REPOSITORY,
      SELLER_PAGE_LIST_READER,
      COMMISSION_POLICY,
      SELLER_DIRECTORY,
      PayoutHoldReleaseProbe,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: SellerPageListDependencies['unitOfWork'],
      ledger: SellerPageListDependencies['ledger'],
      lists: SellerPageListDependencies['lists'],
      policy: SellerPageListDependencies['policy'],
      sellers: SellerPageListDependencies['sellers'],
      release: PayoutHoldReleaseProbe,
      sheetWriter: SellerPageListDependencies['sheetWriter'],
      clock: SellerPageListDependencies['clock'],
    ) => {
      const [releaseKey] = HOLD_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        ledger,
        lists,
        policy,
        sellers,
        probes: { [releaseKey]: release },
        sheetWriter,
        clock,
      });
    },
  };
}

type MarketLedgerUseCaseClass<U> = new (gate: UseCaseGate, deps: MarketLedgerDependencies) => U;

/** The Market-wide Ledger page and its export (accounting plan 2.3). */
function marketLedgerUseCaseProvider<U>(type: MarketLedgerUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      MARKET_LEDGER_READER,
      ORDER_LABELS,
      SELLER_NAMES,
      STORE_NAME_SEARCH,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: MarketLedgerDependencies['unitOfWork'],
      ledger: MarketLedgerDependencies['ledger'],
      orderLabels: MarketLedgerDependencies['orderLabels'],
      sellerNames: MarketLedgerDependencies['sellerNames'],
      storeSearch: MarketLedgerDependencies['storeSearch'],
      sheetWriter: MarketLedgerDependencies['sheetWriter'],
      clock: MarketLedgerDependencies['clock'],
    ) =>
      new type(gate, {
        unitOfWork,
        ledger,
        orderLabels,
        sellerNames,
        storeSearch,
        sheetWriter,
        clock,
      }),
  };
}

function disputeUseCaseProvider<U>(type: DisputeUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DISPUTE_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          DISPUTE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as DisputeDependencies,
      ),
  };
}

type MarketCommissionUseCaseClass<U> = new (
  gate: UseCaseGate,
  deps: MarketCommissionDependencies & AnnouncementDependencies & CategoryDifferenceDependencies,
) => U;

/** The ports of the Market's commission as a setting (ADR-0077). */
const MARKET_COMMISSION_PORTS: readonly [
  keyof (MarketCommissionDependencies & AnnouncementDependencies & CategoryDifferenceDependencies),
  InjectionToken,
][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['versions', MARKET_COMMISSION_REPOSITORY],
  ['marketCommission', MARKET_COMMISSION_READER],
  ['differences', CATEGORY_DIFFERENCE_REPOSITORY],
  ['categories', COMMISSION_CATEGORIES],
  ['offerCategories', OFFER_CATEGORY_REPOSITORY],
  ['policy', COMMISSION_POLICY],
  ['payoutTerms', PAYOUT_TERMS_POLICY],
  ['terms', PAYOUT_TERMS_RESOLVER],
  ['sellerSettings', SELLER_SETTING_REPOSITORY],
  ['cursors', PAYOUT_CURSOR_REPOSITORY],
  ['preview', COMMISSION_PREVIEW_READER],
  ['safety', SAFETY_LIMITS],
  ['sellers', SELLER_DIRECTORY],
  ['names', ADMIN_NAMES],
  ['storeNames', SELLER_NAMES],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

function marketCommissionProvider<U>(type: MarketCommissionUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...MARKET_COMMISSION_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          MARKET_COMMISSION_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as MarketCommissionDependencies &
          AnnouncementDependencies &
          CategoryDifferenceDependencies,
      ),
  };
}

/** Every commission-payouts use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) => new type(gate, dependenciesOf(values)),
  };
}

/**
 * Commission-payouts (Phase 5 package 5, speed mode): the platform commission and the seller
 * ledger. The Market rate is a dated value (ADR-0077; the first one from Market config, AU 15 %); an admin may set a separate rate per
 * seller. `ordering` reads the rates through `COMMISSION_PAYOUTS_FACADE` at checkout and freezes
 * them on the order lines; its worker sends each paid seller order here, and the insert-only
 * ledger records the sale, the delivery fee and the commission; a succeeded refund sends its facts
 * back here and the ledger records the reversal rows. Package 6b adds the payout terms (Market
 * config, an admin's override per seller), the eligibility anchor of each delivered seller order
 * (ordering sends the delivery facts) and the payout holds (an admin's, and a system hold when
 * identity suspends a seller). Package 6d adds the payout run (the payouts, their approval and
 * their transfers to payments), the reconciliation of those transfers and the payout views. The
 * reads and calls of payments are bound late, like the dispute reads below. Package 8b adds the
 * dispute effects: a snapshot of each payments dispute, a hold on the order's seller orders while
 * it is open, a seller notice, and the admin's decision on who bears a lost chargeback. The
 * consumer's reads of payments and ordering are bound late, by `CommissionPayoutsDisputesModule`
 * (payments reaches this module through ordering, so this module cannot import them).
 */
@Module({
  imports: [CatalogModule, IdentityModule, ListsModule, SellersModule, SettingsModule, TaxModule],
  controllers: [
    AdminCommissionController,
    AdminLedgerController,
    AdminMarketCommissionController,
    AdminCategoryDifferenceController,
    SellerLedgerController,
    SellerExclusiveCommissionController,
    AdminPayoutTermsController,
    AdminSellerRateController,
    AdminPayoutHoldsController,
    AdminDisputesController,
    AdminMoneyChecksController,
    AdminDisputeCasesController,
    SellerDisputesController,
    AdminPayoutsController,
    AdminHeldMoneyController,
    AdminPayoutFundingController,
    AdminAccountingOverviewController,
    SellerPayoutsController,
    AdminPayoutOrdersController,
    SellerPayoutOrdersController,
    AdminCommissionInvoicesController,
    SellerCommissionInvoicesController,
  ],
  providers: [
    ...[
      CountFailedPayouts,
      CountMoneyDifferences,
      CountPayoutHolds,
      CountPayoutsToApprove,
      CountDisputesDue,
      CountSellerPayoutHolds,
      CountDisputesOpened,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, COMMISSION_PAYOUTS_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: CommissionPayoutsWorkQueueCountReader,
      ) => new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: CountSellerDisputesNeedingReply,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        COMMISSION_PAYOUTS_WORK_QUEUE_COUNT_READER,
        MARKET_COMMISSION_READER,
        SELLER_PAYOUT_ACCESS,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: CommissionPayoutsWorkQueueCountReader,
        marketCommission: MarketCommissionReader,
        access: SellerPayoutAccess,
      ) =>
        new CountSellerDisputesNeedingReply(gate, { unitOfWork, counts, marketCommission, access }),
    },
    {
      provide: ViewOwedToSellers,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        OWED_TO_SELLERS_READER,
        MONEY_TO_SELLERS_READER,
        COMMISSION_POLICY,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: OwedToSellersReader,
        looks: MoneyToSellersReader,
        policy: CommissionPolicy,
        clock: Clock,
      ) => new ViewOwedToSellers(gate, { unitOfWork, reader, looks, policy, clock }),
    },
    {
      provide: ViewMoneyToSellers,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, MONEY_TO_SELLERS_READER, MarketRegistry],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: MoneyToSellersReader,
        markets: MarketRegistry,
      ) =>
        new ViewMoneyToSellers(gate, {
          unitOfWork,
          counts,
          marketOf: (market) => markets.get(market.marketId),
        }),
    },
    {
      provide: COMMISSION_PAYOUTS_WORK_QUEUE_FACADE,
      inject: [
        CountFailedPayouts,
        CountPayoutHolds,
        CountDisputesDue,
        CountSellerDisputesNeedingReply,
        CountSellerPayoutHolds,
        CountDisputesOpened,
        CountPayoutsToApprove,
        ViewMoneyToSellers,
        CountMoneyDifferences,
      ],
      useFactory: (
        failedPayouts: CountFailedPayouts,
        payoutHolds: CountPayoutHolds,
        disputesDue: CountDisputesDue,
        sellerDisputes: CountSellerDisputesNeedingReply,
        sellerHolds: CountSellerPayoutHolds,
        disputesOpened: CountDisputesOpened,
        payoutsToApprove: CountPayoutsToApprove,
        moneyToSellers: ViewMoneyToSellers,
        moneyDifferences: CountMoneyDifferences,
      ) =>
        new CommissionPayoutsWorkQueueFacadeImplementation(
          failedPayouts,
          payoutHolds,
          disputesDue,
          sellerDisputes,
          sellerHolds,
          disputesOpened,
          payoutsToApprove,
          moneyToSellers,
          moneyDifferences,
        ),
    },
    // Reporting's reads of the ledger (dashboards v2, phase 1, PR 4): rule `system`, read only.
    ...[
      LedgerReportEntriesQuery,
      LedgerEntriesRecordedQuery,
      DeliveryCreditsQuery,
      LedgerNetRevenueEntriesQuery,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, LEDGER_REPORT_READER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, reader: LedgerReportReader) =>
        new type(gate, { unitOfWork, reader }),
    })),
    {
      provide: ReleasedSalesOf,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, RELEASED_SALES_READER, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        releasedSales: ReleasedSalesReader,
        clock: Clock,
      ) => new ReleasedSalesOf(gate, { unitOfWork, releasedSales, clock }),
    },
    {
      provide: COMMISSION_PAYOUTS_RELEASED_SALES_FACADE,
      inject: [ReleasedSalesOf],
      useFactory: (sales: ReleasedSalesOf): CommissionPayoutsReleasedSalesFacade => ({
        releasedSales: (context, query) => sales.execute(context, query),
      }),
    },
    {
      provide: COMMISSION_PAYOUTS_REWARDS_FACADE,
      inject: [
        GrantCommissionRewards,
        CloseCommissionRewards,
        HoldCommissionRewards,
        StaleRewardHolds,
        SettleRewardHolds,
        ViewOwnCommissionRewards,
      ],
      useFactory: (
        grant: GrantCommissionRewards,
        close: CloseCommissionRewards,
        hold: HoldCommissionRewards,
        stale: StaleRewardHolds,
        settle: SettleRewardHolds,
        own: ViewOwnCommissionRewards,
      ): CommissionPayoutsRewardsFacade => ({
        grantCommissionRewards: (context, request) => grant.execute(context, request),
        closeCommissionRewards: (context, request) => close.execute(context, request),
        holdCommissionRewards: (context, request) => hold.execute(context, request),
        staleRewardHolds: (context, query) => stale.execute(context, query),
        settleRewardHolds: (context, request) => settle.execute(context, request),
        ownCommissionRewards: (context, query) => own.execute(context, query),
      }),
    },
    {
      provide: CommissionRewardCostQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, LEDGER_REPORT_READER, COMMISSION_POLICY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: LedgerReportReader,
        policy: CommissionRewardTax,
      ) => new CommissionRewardCostQuery(gate, { unitOfWork, reader, policy }),
    },
    {
      provide: COMMISSION_PAYOUTS_REPORTING_FACADE,
      inject: [
        LedgerReportEntriesQuery,
        LedgerEntriesRecordedQuery,
        DeliveryCreditsQuery,
        LedgerNetRevenueEntriesQuery,
        CommissionRewardCostQuery,
      ],
      useFactory: (
        entries: LedgerReportEntriesQuery,
        recorded: LedgerEntriesRecordedQuery,
        credits: DeliveryCreditsQuery,
        netRevenue: LedgerNetRevenueEntriesQuery,
        rewardCost: CommissionRewardCostQuery,
      ) =>
        new CommissionPayoutsReportingFacadeImplementation(
          entries,
          recorded,
          credits,
          netRevenue,
          rewardCost,
        ),
    },
    {
      provide: COMMISSION_PAYOUTS_GENERAL_RATE_FACADE,
      inject: [ViewGeneralCommissionRate],
      useFactory: generalRateFacade,
    },
    {
      provide: COMMISSION_PAYOUTS_OWN_RATES_FACADE,
      inject: [ListOwnRates],
      useFactory: ownRatesFacade,
    },
    PersistenceModule.outboxWriterFor('commission-payouts'),
    PersistenceModule.securityEventsFor('commission-payouts'),
    registerEvents('commission-payouts', COMMISSION_PAYOUTS_EVENTS),
    {
      provide: COMMISSION_RATE_REVERTER,
      inject: [SELLER_NAMES, ...PORTS.map(([, token]) => token)],
      useFactory: (names: SellerNames, ...values: unknown[]) =>
        new SellerSettingReverter(
          COMMISSION_RATE_SCOPE,
          ScheduleSellerRate.access,
          dependenciesOf(values),
          names,
        ),
    },
    {
      provide: PAYOUT_TERMS_REVERTER,
      inject: [SELLER_NAMES, ...PORTS.map(([, token]) => token)],
      useFactory: (names: SellerNames, ...values: unknown[]) =>
        new SellerSettingReverter(
          PAYOUT_TERMS_SCOPE,
          ScheduleSellerSetting.access,
          dependenciesOf(values),
          names,
        ),
    },
    COMMISSION_PAYOUTS_SYSTEM_CHANGES.reverter(
      COMMISSION_RATE_SUBJECT_KIND,
      MONEY_REVIEW_AREA,
      COMMISSION_RATE_REVERTER,
    ),
    COMMISSION_PAYOUTS_SYSTEM_CHANGES.reverter(
      PAYOUT_TERMS_SUBJECT_KIND,
      MONEY_REVIEW_AREA,
      PAYOUT_TERMS_REVERTER,
    ),
    { provide: DISPUTE_SOURCE, useClass: LateBoundDisputeSource },
    { provide: ORDER_PAYMENT_LOOKUP, useClass: LateBoundOrderPaymentLookup },
    { provide: PAYMENTS_PAYOUTS, useClass: LateBoundPaymentsPayouts },
    { provide: MONEY_CHECK_SOURCE, useClass: LateBoundMoneyCheckSource },
    { provide: CREDIT_BOOKS, useClass: LateBoundCreditBooks },
    { provide: ORDER_LABELS, useClass: LateBoundOrderLabels },
    { provide: PAYOUT_ACCOUNT_STATES, useClass: LateBoundPayoutAccountStates },
    PersistenceModule.auditWriterFor('commission-payouts'),
    registerAuditActions('commission-payouts', COMMISSION_PAYOUTS_AUDIT_ACTIONS),
    registerPermissions('commission-payouts', COMMISSION_PAYOUTS_PERMISSIONS),
    registerLists('commission-payouts', COMMISSION_PAYOUTS_LISTS),
    registerStepUpActions('commission-payouts', COMMISSION_PAYOUTS_STEP_UP_ACTIONS),
    // Package 6b: identity's seller access suspends or reinstates a seller's payouts
    // (commission_payouts.inbox).
    registerSubscriptionsFrom(
      'commission-payouts',
      [
        PlaceSellerSuspendedHold,
        NoteSellerReinstated,
        PlacePayoutReviewHold,
        PlacePayoutReportHold,
      ],
      (
        suspended: PlaceSellerSuspendedHold,
        reinstated: NoteSellerReinstated,
        review: PlacePayoutReviewHold,
        report: PlacePayoutReportHold,
      ) => [
        ...sellerAccessSubscriptions(suspended, reinstated),
        ...payoutReviewSubscriptions(review),
        ...payoutReportSubscriptions(report),
      ],
    ),
    ...commissionPayoutsProviders,
    ...monthEndProviders,
    ...disputeCaseProviders,
    ...[
      CommissionRates,
      OwnCommissionOn,
      RecordSellerOrderPaid,
      RecordSellerCashback,
      SellerOrderPayoutAnchorQuery,
      SellerOrderReleaseQuery,
      RecordSellerCashbackReturn,
      RecordSellerPoints,
      RecordRefund,
      RecordSellerOrderDelivered,
      PlaceSellerSuspendedHold,
      PlacePayoutReviewHold,
      PlacePayoutReportHold,
      NoteSellerReinstated,
      ViewCommissionRate,
      ViewGeneralCommissionRate,
      ListOwnRates,
      PreviewSellerRate,
      ScheduleSellerRate,
      CancelSellerRate,
      ViewSellerPayoutTerms,
      PreviewSellerSetting,
      ScheduleSellerSetting,
      CancelSellerSetting,
      PlacePayoutHold,
      ReleasePayoutHold,
      ViewOwnLedger,
      ViewOwnExclusiveCommission,
      GrantCommissionRewards,
      CloseCommissionRewards,
      HoldCommissionRewards,
      StaleRewardHolds,
      SettleRewardHolds,
      ViewOwnCommissionRewards,
      ReleaseCancelledRewards,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    ...[
      ViewMarketCommission,
      PreviewMarketCommission,
      ScheduleMarketCommission,
      CancelMarketCommission,
      ViewCategoryDifferences,
      PreviewCategoryDifference,
      ScheduleCategoryDifference,
      CancelCategoryDifference,
      RecordMarketCommissionStarts,
      FollowCategoryMoves,
      DueCommissionAnnouncements,
      UntouchedSellers,
    ].map((type) => marketCommissionProvider(type as MarketCommissionUseCaseClass<unknown>)),
    {
      provide: COMMISSION_ANNOUNCEMENTS_FACADE,
      inject: [DueCommissionAnnouncements, UntouchedSellers],
      useFactory: (
        due: DueCommissionAnnouncements,
        untouched: UntouchedSellers,
      ): CommissionAnnouncementsFacade => ({
        dueAnnouncements: (context) => due.execute(context, {}),
        untouchedSellers: (context, change, sellerIds) =>
          untouched.execute(context, { change, sellerIds }),
      }),
    },
    ...[
      SyncDispute,
      ViewDispute,
      DecideDispute,
      ListOwnDisputes,
      SellerLostDisputes,
      SellerOrdersLostToDisputes,
    ].map((type) => disputeUseCaseProvider(type as DisputeUseCaseClass<unknown>)),
    ...[
      RunPayouts,
      ReconcileInstructions,
      ApplyTransferChange,
      ViewPayout,
      ViewPayoutFunding,
      ApprovePayout,
      ViewNextPayout,
      ListOwnPayoutHolds,
    ].map((type) => payoutUseCaseProvider(type as PayoutUseCaseClass<unknown>)),
    ...[ViewSellerLedger, ExportSellerLedger, ListSellerPayoutHolds, ExportSellerPayoutHolds].map(
      (type) => sellerPageListUseCaseProvider(type as SellerPageListUseCaseClass<unknown>),
    ),
    ...[ViewMarketLedger, ExportMarketLedger].map((type) =>
      marketLedgerUseCaseProvider(type as MarketLedgerUseCaseClass<unknown>),
    ),
    ...[ListOwnPayouts, ExportOwnPayouts].map((type) =>
      ownPayoutListUseCaseProvider(type as OwnPayoutListUseCaseClass<unknown>),
    ),
    ...[
      ListPayoutOrders,
      ExportPayoutOrders,
      ExportPayoutStatement,
      ViewOwnPayout,
      ListOwnPayoutOrders,
      ExportOwnPayoutOrders,
      ExportOwnPayoutStatement,
    ].map((type) => payoutOrdersUseCaseProvider(type as PayoutOrdersUseCaseClass<unknown>)),
    ...[IssueCommissionInvoices, IssueCommissionNotes].map((type) =>
      commissionDocumentUseCaseProvider<CommissionDocumentDependencies, unknown>(
        type,
        COMMISSION_DOCUMENT_PORTS,
      ),
    ),
    ...[ViewCommissionInvoice, ViewOwnCommissionInvoice].map((type) =>
      commissionDocumentUseCaseProvider<CommissionDocumentReadDependencies, unknown>(
        type,
        COMMISSION_DOCUMENT_READ_PORTS,
      ),
    ),
    ...[ListHeldMoney, ExportHeldMoney].map((type) =>
      heldMoneyUseCaseProvider(type as HeldMoneyUseCaseClass<unknown>),
    ),
    ...[ListPayouts, ExportPayouts].map((type) =>
      payoutListUseCaseProvider(type as PayoutListUseCaseClass<unknown>),
    ),
    ...[ListDisputes, ExportDisputes].map((type) =>
      disputeListUseCaseProvider(type as DisputeListUseCaseClass<unknown>),
    ),
    ...[
      PayoutApproveProbe,
      PayoutHoldPlaceProbe,
      PayoutHoldReleaseProbe,
      DisputeAttributeProbe,
      MoneyCheckCloseProbe,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new type(gate),
    })),
    ...[
      ViewMoneyChecks,
      ListMoneyDifferences,
      ExportMoneyDifferences,
      ViewMoneyDifference,
      CloseMoneyDifference,
    ].map((type): FactoryProvider => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        MoneyCheckCloseProbe,
        ...ADMIN_MONEY_CHECK_PORTS.map(([, token]) => token),
      ],
      useFactory: (gate: UseCaseGate, close: MoneyCheckCloseProbe, ...values: unknown[]) =>
        new type(gate, {
          ...Object.fromEntries(
            ADMIN_MONEY_CHECK_PORTS.map(([name], index) => [name, values[index]]),
          ),
          probes: { [COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE.key]: close },
        } as unknown as AdminMoneyCheckDependencies),
    })),
    {
      provide: CheckMoney,
      inject: [USE_CASE_GATE, ...MONEY_CHECK_PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
        new CheckMoney(
          gate,
          Object.fromEntries(
            MONEY_CHECK_PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as MoneyCheckDependencies,
        ),
    },
    {
      provide: CheckBooks,
      inject: [USE_CASE_GATE, ...MONEY_BOOKS_PORTS.map(([, token]) => token)],
      useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
        new CheckBooks(
          gate,
          Object.fromEntries(
            MONEY_BOOKS_PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as MoneyBooksDependencies,
        ),
    },
    // Accounting 1.3 and 1.4: the nightly comparison of our books with Stripe, and with each other,
    // once per Market.
    registerJobsFrom(
      'commission-payouts',
      [CheckMoney, CheckBooks],
      (money: CheckMoney, books: CheckBooks) => [checkMoneyJob(money), checkBooksJob(books)],
    ),
    // Package 6d: the payout run (every 15 minutes) and the reconciliation of instructed
    // transfers (every 5 minutes), once per Market under the scheduler's advisory lock.
    registerJobsFrom(
      'commission-payouts',
      [RunPayouts, ReconcileInstructions, RecordMarketCommissionStarts, FollowCategoryMoves],
      (
        run: RunPayouts,
        reconcile: ReconcileInstructions,
        starts: RecordMarketCommissionStarts,
        moves: FollowCategoryMoves,
      ) => [
        payoutRunJob(run),
        reconcileInstructionsJob(reconcile),
        marketCommissionStartsJob(starts),
        categoryMovesJob(moves),
      ],
    ),
    // Tax 3.5: the commission invoices and their notes, once a minute per Market.
    registerJobsFrom(
      'commission-payouts',
      [IssueCommissionInvoices, IssueCommissionNotes],
      (invoices: IssueCommissionInvoices, notes: IssueCommissionNotes) => [
        issueCommissionInvoicesJob(invoices),
        issueCommissionNotesJob(notes),
      ],
    ),
    {
      provide: COMMISSION_PAYOUTS_FACADE,
      inject: [
        CommissionRates,
        RecordSellerOrderPaid,
        RecordRefund,
        RecordSellerOrderDelivered,
        SellerLostDisputes,
        OwnCommissionOn,
        RecordSellerCashback,
        SellerOrderPayoutAnchorQuery,
        RecordSellerCashbackReturn,
        SellerOrderReleaseQuery,
        SellerOrdersLostToDisputes,
        RecordSellerPoints,
      ],
      useFactory: (
        rates: CommissionRates,
        record: RecordSellerOrderPaid,
        refund: RecordRefund,
        delivered: RecordSellerOrderDelivered,
        lost: SellerLostDisputes,
        own: OwnCommissionOn,
        cashback: RecordSellerCashback,
        anchor: SellerOrderPayoutAnchorQuery,
        cashbackReturn: RecordSellerCashbackReturn,
        release: SellerOrderReleaseQuery,
        lostToDisputes: SellerOrdersLostToDisputes,
        sellerPoints: RecordSellerPoints,
      ) =>
        new CommissionPayoutsFacadeImplementation(
          rates,
          record,
          refund,
          delivered,
          lost,
          own,
          cashback,
          anchor,
          cashbackReturn,
          release,
          lostToDisputes,
          sellerPoints,
        ),
    },
  ],
  // The dispute pieces are exported for the binding module of the same folder only (they are not
  // part of the module's entry point).
  exports: [
    COMMISSION_PAYOUTS_MONTH_END_FACADE,
    COMMISSION_PAYOUTS_FACADE,
    COMMISSION_PAYOUTS_GENERAL_RATE_FACADE,
    COMMISSION_PAYOUTS_OWN_RATES_FACADE,
    COMMISSION_ANNOUNCEMENTS_FACADE,
    COMMISSION_PAYOUTS_RELEASED_SALES_FACADE,
    COMMISSION_PAYOUTS_REWARDS_FACADE,
    COMMISSION_PAYOUTS_REPORTING_FACADE,
    COMMISSION_PAYOUTS_WORK_QUEUE_FACADE,
    SyncDispute,
    ReleaseCancelledRewards,
    DISPUTE_SOURCE,
    ORDER_PAYMENT_LOOKUP,
    ApplyTransferChange,
    PAYMENTS_PAYOUTS,
    MONEY_CHECK_SOURCE,
    CREDIT_BOOKS,
    ORDER_LABELS,
    PAYOUT_ACCOUNT_STATES,
    DISPUTE_CASE_SOURCES,
  ],
})
export class CommissionPayoutsModule {}
