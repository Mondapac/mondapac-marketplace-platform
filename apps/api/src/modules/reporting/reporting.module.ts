import { Module } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { CATALOG_FACADE, CatalogModule, type CatalogFacade } from '../catalog';
import { SETTINGS_FACADE, SettingsModule, type SettingsFacade } from '../settings';
import { SELLER_GOAL_STORE, type SellerGoalStore } from './application/ports/seller-goal-store';
import { SetSellerMonthlyGoal } from './application/use-cases/set-seller-monthly-goal.use-case';
import { ViewMarketplaceMonthlyTarget } from './application/use-cases/view-marketplace-monthly-target.use-case';
import {
  ViewSellerMonthlyGoal,
  type SellerGoalDependencies,
} from './application/use-cases/view-seller-monthly-goal.use-case';
import { ENGAGEMENT_FACADE, EngagementModule, type EngagementFacade } from '../engagement';
import { ENGAGEMENT_SOURCES, type EngagementSources } from './application/ports/engagement-sources';
import { ENGAGEMENT_STORE, type EngagementStore } from './application/ports/engagement-store';
import { SnapshotDailyEngagement } from './application/use-cases/snapshot-daily-engagement.use-case';
import {
  GUEST_SIGN_UP_SOURCES,
  type GuestSignUpSources,
} from './application/ports/guest-sign-up-sources';
import {
  GUEST_SIGN_UP_STORE,
  type GuestSignUpStore,
} from './application/ports/guest-sign-up-store';
import {
  SELLER_SIGN_UP_SOURCES,
  type SellerSignUpSources,
} from './application/ports/seller-sign-up-sources';
import {
  SELLER_SIGN_UP_STORE,
  type SellerSignUpStore,
} from './application/ports/seller-sign-up-store';
import { SyncSellerSignUps } from './application/use-cases/sync-seller-sign-ups.use-case';
import { ViewMarketplaceSellerSignUps } from './application/use-cases/view-marketplace-seller-sign-ups.use-case';
import { FacadeSellerSignUpSources } from './infrastructure/facade-seller-sign-up-sources';
import { syncSellerSignUpsJob } from './presentation/jobs/sync-seller-sign-ups.job';
import { RollUpGuestSignUps } from './application/use-cases/roll-up-guest-sign-ups.use-case';
import { BuildMonthEnds } from './application/use-cases/build-month-ends.use-case';
import { PurgeMonthEnds } from './application/use-cases/purge-month-ends.use-case';
import { monthEndProviders } from './infrastructure/month-end-providers';
import { buildMonthEndsJob, purgeMonthEndsJob } from './presentation/jobs/month-ends.job';
import { MonthEndController } from './presentation/month-end.controller';
import {
  SIGN_UP_TEST_SOURCE,
  type SignUpTestSource,
} from './application/ports/sign-up-test-source';
import {
  FacadeGuestSignUpSources,
  FacadeSignUpTestSource,
} from './infrastructure/facade-guest-sign-up-sources';
import { rollUpGuestSignUpsJob } from './presentation/jobs/roll-up-guest-sign-ups.job';
import {
  IDENTITY_SELLER_SIGN_UP_JOURNEYS,
  IdentityModule,
  type SellerSignUpJourneysFacade,
} from '../identity';
import {
  IDENTITY_SIGN_UP_SOURCES,
  type SignUpSourcesFacade,
} from '../identity/contracts/sign-up-sources.facade';
import { REVIEW_SOURCES, type ReviewSources } from './application/ports/review-sources';
import { ViewMarketplaceGuestSignUps } from './application/use-cases/view-marketplace-guest-sign-ups.use-case';
import { ViewMarketplaceReviews } from './application/use-cases/view-marketplace-reviews.use-case';
import { FacadeReviewSources } from './infrastructure/facade-review-sources';
import { REVIEWS_FACADE, ReviewsModule, type ReviewsFacade } from '../reviews';
import { ViewMarketplaceOnTimeRate } from './application/use-cases/view-marketplace-on-time-rate.use-case';
import { ViewMarketplaceSellerOrders } from './application/use-cases/view-marketplace-seller-orders.use-case';
import { ViewMarketplaceSellerSales } from './application/use-cases/view-marketplace-seller-sales.use-case';
import { ViewMarketplaceActiveSellers } from './application/use-cases/view-marketplace-active-sellers.use-case';
import { ViewMarketplaceViewersWhoPaid } from './application/use-cases/view-marketplace-viewers-who-paid.use-case';
import { ViewMarketplaceTopCategory } from './application/use-cases/view-marketplace-top-category.use-case';
import { ViewMarketplaceDeliveryResult } from './application/use-cases/view-marketplace-delivery-result.use-case';
import { ViewMarketplaceTodayOrders } from './application/use-cases/view-marketplace-today-orders.use-case';
import { ViewMarketplaceTodaySales } from './application/use-cases/view-marketplace-today-sales.use-case';
import { TODAY_READER, type TodayReader } from './application/ports/today-reader';
import { ViewMarketplacePaidOrders } from './application/use-cases/view-marketplace-paid-orders.use-case';
import { ViewMarketplaceShoppingFunnel } from './application/use-cases/view-marketplace-shopping-funnel.use-case';
import { ViewMarketplaceDiscountCost } from './application/use-cases/view-marketplace-discount-cost.use-case';
import type { DiscountUsesDependencies } from './application/discount-uses-sync';
import {
  DISCOUNT_USE_SOURCES,
  type DiscountUseSources,
} from './application/ports/discount-use-sources';
import {
  DISCOUNT_USE_STORE,
  MARKETING_READER,
  type DiscountUseStore,
  type MarketingReader,
} from './application/ports/discount-use-store';
import { MARKETING_SOURCES, type MarketingSources } from './application/ports/marketing-sources';
import { BackfillDiscountUses } from './application/use-cases/backfill-discount-uses.use-case';
import { SyncDiscountUses } from './application/use-cases/sync-discount-uses.use-case';
import { ViewMarketplaceCampaignLinkSales } from './application/use-cases/view-marketplace-campaign-link-sales.use-case';
import { ViewMarketplaceFriendReferrals } from './application/use-cases/view-marketplace-friend-referrals.use-case';
import { ViewMarketplacePointsProgram } from './application/use-cases/view-marketplace-points-program.use-case';
import { ViewMarketplaceShopReferrals } from './application/use-cases/view-marketplace-shop-referrals.use-case';
import { ViewMarketplaceCoupons } from './application/use-cases/view-marketplace-coupons.use-case';
import { ViewMarketplaceNewBuyers } from './application/use-cases/view-marketplace-new-buyers.use-case';
import { ViewMarketplaceRunningDiscounts } from './application/use-cases/view-marketplace-running-discounts.use-case';
import { FacadeDiscountUseSources } from './infrastructure/facade-discount-use-sources';
import { FacadeMarketingSources } from './infrastructure/facade-marketing-sources';
import { discountUsesJobs } from './presentation/jobs/discount-uses.jobs';
import { DISCOUNT_SOURCES, type DiscountSources } from './application/ports/discount-sources';
import { FacadeDiscountSources } from './infrastructure/facade-discount-sources';
import {
  PROMOTIONS_REPORTING_FACADE,
  PromotionsModule,
  type PromotionsReportingFacade,
} from '../promotions';
import { FacadeEngagementSources } from './infrastructure/facade-engagement-sources';
import { snapshotDailyEngagementJob } from './presentation/jobs/snapshot-daily-engagement.job';
import { LOYALTY_REPORT_FACADE, LoyaltyModule, type LoyaltyReportFacade } from '../loyalty';
import { SEARCH_REPORTING_FACADE, SearchModule, type SearchReportingFacade } from '../search';
import { SEARCH_SOURCES, type SearchSources } from './application/ports/search-sources';
import { SEARCH_STORE, type SearchStore } from './application/ports/search-store';
import { SnapshotDailySearches } from './application/use-cases/snapshot-daily-searches.use-case';
import { ViewMarketplaceZeroResultSearches } from './application/use-cases/view-marketplace-zero-result-searches.use-case';
import { FacadeSearchSources } from './infrastructure/facade-search-sources';
import { snapshotDailySearchesJob } from './presentation/jobs/snapshot-daily-searches.job';
import { CART_REPORTING_FACADE, CartModule, type CartReportingFacade } from '../cart';
import {
  ABANDONED_CART_SOURCES,
  type AbandonedCartSources,
} from './application/ports/abandoned-cart-sources';
import {
  ABANDONED_CARTS_STORE,
  type AbandonedCartsStore,
} from './application/ports/abandoned-carts-store';
import { SnapshotAbandonedCarts } from './application/use-cases/snapshot-abandoned-carts.use-case';
import { ViewMarketplaceAbandonedCarts } from './application/use-cases/view-marketplace-abandoned-carts.use-case';
import { FacadeAbandonedCartSources } from './infrastructure/facade-abandoned-cart-sources';
import { snapshotAbandonedCartsJob } from './presentation/jobs/snapshot-abandoned-carts.job';
import {
  COMMISSION_PAYOUTS_REPORTING_FACADE,
  CommissionPayoutsModule,
  type CommissionPayoutsReportingFacade,
} from '../commission-payouts';
import { DeliveryCostRecorder } from './application/delivery-cost-recorder';
import type {
  CourierInvoicesDependencies,
  InvoiceTaxBackfillDependencies,
} from './application/courier-invoices-sync';
import type {
  DeliveryBackfillDependencies,
  DeliveryCostsDependencies,
} from './application/delivery-costs-sync';
import {
  COURIER_INVOICE_SOURCES,
  type CourierInvoiceSources,
} from './application/ports/courier-invoice-sources';
import {
  COURIER_INVOICE_STORE,
  type CourierInvoiceStore,
} from './application/ports/courier-invoice-store';
import {
  DELIVERY_COST_SOURCES,
  type DeliveryCostSources,
} from './application/ports/delivery-cost-sources';
import {
  DELIVERY_COST_STORE,
  type DeliveryCostStore,
} from './application/ports/delivery-cost-store';
import { BackfillDeliveryCosts } from './application/use-cases/backfill-delivery-costs.use-case';
import { RecordCourierInvoice } from './application/use-cases/record-courier-invoice.use-case';
import { SyncCourierInvoices } from './application/use-cases/sync-courier-invoices.use-case';
import { ReconcileDeliveryCosts } from './application/use-cases/reconcile-delivery-costs.use-case';
import { RecordDeliveryCosts } from './application/use-cases/record-delivery-costs.use-case';
import { FacadeCourierInvoiceSources } from './infrastructure/facade-courier-invoice-sources';
import { FacadeDeliveryCostSources } from './infrastructure/facade-delivery-cost-sources';
import { backfillDeliveryCostsJob } from './presentation/jobs/backfill-delivery-costs.job';
import { syncCourierInvoicesJob } from './presentation/jobs/sync-courier-invoices.job';
import { courierInvoicesSubscriptions } from './presentation/subscribers/courier-invoices.subscriptions';
import { reconcileDeliveryCostsJob } from './presentation/jobs/reconcile-delivery-costs.job';
import { deliveryCostsSubscriptions } from './presentation/subscribers/delivery-costs.subscriptions';
import {
  DELIVERY_REPORT_LABELS,
  type DeliveryListLabels,
  type DeliveryReportLabels,
} from './application/ports/delivery-report-labels';
import {
  DELIVERY_REPORT_READER,
  type DeliveryReportReader,
} from './application/ports/delivery-report-reader';
import type { DeliveryReportDependencies } from './application/delivery-report-flow';
import {
  DELIVERY_LIST_READER,
  type DeliveryListReader,
} from './application/ports/delivery-list-reader';
import type { DeliveryExportDependencies } from './application/delivery-list-export';
import { DeliveryCostsViewProbe } from './application/use-cases/delivery-costs-view-probe.use-case';
import { ExportDeliveries } from './application/use-cases/export-deliveries.use-case';
import { ListDeliveries } from './application/use-cases/list-deliveries.use-case';
import { DeliveriesController } from './presentation/deliveries.controller';
import { ExportDeliveryReport } from './application/use-cases/export-delivery-report.use-case';
import { ViewDeliveryReport } from './application/use-cases/view-delivery-report.use-case';
import { ViewMarketplaceDeliveryCosts } from './application/use-cases/view-marketplace-delivery-costs.use-case';
import { FacadeDeliveryReportLabels } from './infrastructure/facade-delivery-report-labels';
import { TaxReportController } from './presentation/tax-report.controller';
import { DeliveryReportController } from './presentation/delivery-report.controller';
import {
  SELLER_SETUP_PROGRESS,
  SELLERS_FACADE,
  SellersModule,
  type SellersFacade,
  type SellerSetupProgressReader,
} from '../sellers';
import { LedgerRecorder } from './application/ledger-recorder';
import type {
  LedgerBackfillDependencies,
  LedgerFactsDependencies,
} from './application/ledger-facts-sync';
import type { LedgerKpiDependencies } from './application/ledger-kpi-flow';
import { LEDGER_KPI_READER, type LedgerKpiReader } from './application/ports/ledger-kpi-reader';
import { LEDGER_SOURCES, type LedgerSources } from './application/ports/ledger-sources';
import { BackfillLedger } from './application/use-cases/backfill-ledger.use-case';
import { RecordLedgerFacts } from './application/use-cases/record-ledger-facts.use-case';
import { ViewMarketplaceNetRevenueBreakdown } from './application/use-cases/view-marketplace-net-revenue-breakdown.use-case';
import {
  CAMPAIGN_REPORT_READER,
  type CampaignReportReader,
} from './application/ports/campaign-report-reader';
import { CAMPAIGN_SOURCES, type CampaignSources } from './application/ports/campaign-sources';
import {
  ViewCampaignMargin,
  type CampaignMarginDependencies,
} from './application/use-cases/view-campaign-margin.use-case';
import { ViewCampaignResults } from './application/use-cases/view-campaign-results.use-case';
import { FacadeCampaignSources } from './infrastructure/facade-campaign-sources';
import { CampaignReportController } from './presentation/campaign-report.controller';
import { ViewMarketplaceCommission } from './application/use-cases/view-marketplace-commission.use-case';
import type { NetRevenueKpiDependencies } from './application/net-revenue-kpi-flow';
import {
  NET_REVENUE_KPI_READER,
  type NetRevenueKpiReader,
} from './application/ports/net-revenue-kpi-reader';
import { ViewSellerNetEarnings } from './application/use-cases/view-seller-net-earnings.use-case';
import { FacadeLedgerSources } from './infrastructure/facade-ledger-sources';
import { backfillLedgerJob } from './presentation/jobs/backfill-ledger.job';
import { ledgerFactsSubscriptions } from './presentation/subscribers/ledger-facts.subscriptions';
import {
  ORDERING_REPORTING_FACADE,
  OrderingModule,
  type OrderingReportingFacade,
} from '../ordering';
import { MARKETING_REPORT_FACADE, MarketingModule, type MarketingReportFacade } from '../marketing';
import {
  SHIPPING_REPORTING_FACADE,
  ShippingModule,
  type ShippingReportingFacade,
} from '../shipping';
import {
  PAYMENTS_REPORTING_FACADE,
  PaymentsModule,
  type PaymentsReportingFacade,
} from '../payments';
import { WALLET_REPORTING_FACADE, WalletModule, type WalletReportingFacade } from '../wallet';
import {
  ORDER_NET_REVENUE_SOURCES,
  type OrderNetRevenueSources,
} from './application/ports/order-net-revenue-sources';
import { FacadeOrderNetRevenueSources } from './infrastructure/facade-order-net-revenue-sources';
import {
  ORDER_NET_REVENUE_STORE,
  type OrderNetRevenueStore,
} from './application/ports/order-net-revenue-store';
import {
  OrderNetRevenueRecorder,
  PlatformCreditRecorder,
} from './application/order-net-revenue-recorder';
import type { NetRevenueBackfillDependencies } from './application/order-net-revenue-backfill';
import type { NetRevenueReconcileDependencies } from './application/order-net-revenue-reconcile';
import type { OrderNetRevenueDependencies } from './application/order-net-revenue-sync';
import { BackfillNetRevenue } from './application/use-cases/backfill-net-revenue.use-case';
import { ReconcileNetRevenue } from './application/use-cases/reconcile-net-revenue.use-case';
import { RecordNetRevenue } from './application/use-cases/record-net-revenue.use-case';
import { backfillNetRevenueJob } from './presentation/jobs/backfill-net-revenue.job';
import { reconcileNetRevenueJob } from './presentation/jobs/reconcile-net-revenue.job';
import { netRevenueSubscriptions } from './presentation/subscribers/net-revenue.subscriptions';
import type { AdminKpiDependencies } from './application/admin-kpi-flow';
import type { BackfillDependencies } from './application/backfill-history';
import { FactRecorder } from './application/fact-recorder';
import { ADMIN_KPI_READER, type AdminKpiReader } from './application/ports/admin-kpi-reader';
import {
  BACKFILL_PROGRESS_STORE,
  type BackfillProgressStore,
} from './application/ports/backfill-progress-store';
import { FACT_STORE, type FactStore } from './application/ports/fact-store';
import {
  MARKET_REGIONS,
  MARKET_ZONE,
  type MarketRegions,
  type MarketZone,
} from './application/ports/market-zone';
import { REPORT_SOURCES, type ReportSources } from './application/ports/report-sources';
import type { ReportFactsDependencies } from './application/report-facts-sync';
import { ViewMarketplaceFinanceKpis } from './application/use-cases/view-marketplace-finance-kpis.use-case';
import { ViewMarketplaceTopCategories } from './application/use-cases/view-marketplace-top-categories.use-case';
import { ViewMarketplaceTopSellers } from './application/use-cases/view-marketplace-top-sellers.use-case';
import { ViewMarketplaceOperationsKpis } from './application/use-cases/view-marketplace-operations-kpis.use-case';
import { ViewMarketplaceOrdersByState } from './application/use-cases/view-marketplace-orders-by-state.use-case';
import { ViewMarketplaceOrderStatus } from './application/use-cases/view-marketplace-order-status.use-case';
import { BackfillHistory } from './application/use-cases/backfill-history.use-case';
import { ReconcileReportFacts } from './application/use-cases/reconcile-report-facts.use-case';
import { RecordReportFacts } from './application/use-cases/record-report-facts.use-case';
import { SELLER_KPI_READER, type SellerKpiReader } from './application/ports/seller-kpi-reader';
import {
  ViewSellerKpis,
  type ViewSellerKpisDependencies,
} from './application/use-cases/view-seller-kpis.use-case';
import { ExportMarketplaceDaily } from './application/use-cases/export-marketplace-daily.use-case';
import { ExportSellerDaily } from './application/use-cases/export-seller-daily.use-case';
import { REPORTING_KPI_FACADE } from './contracts';
import { REPORTING_PERMISSIONS } from './contracts/permissions';
import { REPORTING_AUDIT_ACTIONS } from './domain/audit';
import { AdminReportsController } from './presentation/admin-reports.controller';
import { FacadeReportSources } from './infrastructure/facade-report-sources';
import { reportingProviders } from './infrastructure/reporting-providers';
import { ownTaxProviders } from './infrastructure/own-tax-providers';
import { taxReportProviders } from './infrastructure/tax-report-providers';
import { ViewMarketplaceOwnTax } from './application/use-cases/view-marketplace-own-tax.use-case';
import { REPORTING_LISTS } from './application/saved-filters/list-definitions';
import { ListsModule, registerLists } from '../lists';
import { TaxModule } from '../tax';
import { registrationWarningProviders } from './infrastructure/registration-warning-providers';
import {
  REGISTRATION_WARNING_SOURCES,
  type RegistrationWarningSources,
} from './application/ports/registration-warning-sources';
import { SELLER_TAX_READER, type SellerTaxReader } from './application/ports/seller-tax-reader';
import { ViewSellerRegistrationWarning } from './application/use-cases/view-seller-registration-warning.use-case';
import { SellerRegistrationWarningController } from './presentation/seller-registration-warning.controller';
import { ReportingKpiFacadeImplementation } from './presentation/reporting-kpi.facade';
import { backfillHistoryJob } from './presentation/jobs/backfill-history.job';
import { SellerKpisController } from './presentation/seller-kpis.controller';
import { reconcileReportFactsJob } from './presentation/jobs/reconcile-report-facts.job';
import { reportFactsSubscriptions } from './presentation/subscribers/report-facts.subscriptions';

const REPORT_FACTS_DEPENDENCIES = Symbol('REPORT_FACTS_DEPENDENCIES');
const ADMIN_KPI_DEPENDENCIES = Symbol('ADMIN_KPI_DEPENDENCIES');
const LEDGER_FACTS_DEPENDENCIES = Symbol('LEDGER_FACTS_DEPENDENCIES');
const DELIVERY_COSTS_DEPENDENCIES = Symbol('DELIVERY_COSTS_DEPENDENCIES');
const COURIER_INVOICES_DEPENDENCIES = Symbol('COURIER_INVOICES_DEPENDENCIES');
const DELIVERY_REPORT_DEPENDENCIES = Symbol('DELIVERY_REPORT_DEPENDENCIES');
const ORDER_NET_REVENUE_DEPENDENCIES = Symbol('ORDER_NET_REVENUE_DEPENDENCIES');
const LEDGER_KPI_DEPENDENCIES = Symbol('LEDGER_KPI_DEPENDENCIES');
const NET_REVENUE_KPI_DEPENDENCIES = Symbol('NET_REVENUE_KPI_DEPENDENCIES');
const CAMPAIGN_REPORT_DEPENDENCIES = Symbol('CAMPAIGN_REPORT_DEPENDENCIES');
const SELLER_GOAL_DEPENDENCIES = Symbol('SELLER_GOAL_DEPENDENCIES');

/**
 * The reporting module (dashboards upgrade, option B, phase 3): the facts behind the dashboard
 * numbers and their daily rollups. It reads no table of another module: the facts come from
 * ordering's reporting facade and catalog's `offerPrimaryCategories`, through the event worker
 * (ordering's order and refund events) and the nightly reconcile; the ledger facts come from
 * commission-payouts' reporting facade (its `ledger-recorded` event and the ledger backfill); the
 * delivery costs from the reporting facades of ordering, shipping and commission-payouts (their
 * order, refund and courier events, a nightly reconcile and a backfill of their own); the net
 * revenue of each order from the reporting facades of ordering, commission-payouts, promotions,
 * payments and the wallet, added up with those delivery costs and ledger facts (their events, a
 * nightly check and a backfill of their own); the
 * shopping funnel's daily counts from ordering's checkouts and engagement's count (dashboards v2,
 * phase 2: a nightly snapshot, counts only); the zero-result searches from search's texts and
 * engagement's searcher counts (the same phase: texts at least ten customers searched); the
 * discount uses from the reporting facades of promotions and ordering (marketing plan, PR 0.8: a
 * sync every five minutes, a nightly one and a backfill, for no event says when promotions has
 * confirmed a use) with the running discounts and the returning buyers at request time; the abandoned carts from cart's reporting facade (a nightly snapshot: a
 * count and an approximate value); the names of the delivery cost report from sellers' facade and
 * ordering's references at request time (nothing stored); the Market's monthly revenue target from the settings
 * facade. No
 * module imports it. It publishes no event. Its own keys are the two daily exports' (dashboards v2,
 * PR 5), each audited, the delivery cost report's (PR 1.4) and the seller's monthly goal (phase 2), the one table it holds that is not
 * derived data. The history backfill job brings the facts recorded before the module was
 * deployed in, once.
 */
@Module({
  imports: [
    PersistenceModule,
    OrderingModule,
    CatalogModule,
    ShippingModule,
    CommissionPayoutsModule,
    SettingsModule,
    EngagementModule,
    ReviewsModule,
    SearchModule,
    PromotionsModule,
    PaymentsModule,
    WalletModule,
    CartModule,
    SellersModule,
    MarketingModule,
    LoyaltyModule,
    IdentityModule,
    TaxModule,
    ListsModule,
  ],
  controllers: [
    SellerKpisController,
    SellerRegistrationWarningController,
    AdminReportsController,
    DeliveryReportController,
    DeliveriesController,
    TaxReportController,
    MonthEndController,
    CampaignReportController,
  ],
  providers: [
    ...reportingProviders,
    ...registrationWarningProviders,
    ...ownTaxProviders,
    ...monthEndProviders,
    ...taxReportProviders,
    registerLists('reporting', REPORTING_LISTS),
    PersistenceModule.auditWriterFor('reporting'),
    registerAuditActions('reporting', REPORTING_AUDIT_ACTIONS),
    registerPermissions('reporting', REPORTING_PERMISSIONS),
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    {
      provide: ExportSellerDaily,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        SELLER_KPI_READER,
        MARKET_ZONE,
        CLOCK,
        AUDIT_WRITER,
        SHEET_WRITER,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: SellerKpiReader,
        zone: MarketZone,
        clock: Clock,
        audit: AuditWriter,
        sheetWriter: SheetWriter,
      ) => new ExportSellerDaily(gate, { unitOfWork, reader, zone, clock, audit, sheetWriter }),
    },
    {
      provide: ExportMarketplaceDaily,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ADMIN_KPI_READER,
        MARKET_ZONE,
        CLOCK,
        AUDIT_WRITER,
        SHEET_WRITER,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: AdminKpiReader,
        zone: MarketZone,
        clock: Clock,
        audit: AuditWriter,
        sheetWriter: SheetWriter,
      ) =>
        new ExportMarketplaceDaily(gate, { unitOfWork, reader, zone, clock, audit, sheetWriter }),
    },
    {
      provide: ViewSellerKpis,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SELLER_KPI_READER, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: SellerKpiReader,
        zone: MarketZone,
        clock: Clock,
      ) =>
        new ViewSellerKpis(gate, {
          unitOfWork,
          reader,
          zone,
          clock,
        } satisfies ViewSellerKpisDependencies),
    },
    // The warning near the tax registration limit (tax section PR 4.2).
    {
      provide: ViewSellerRegistrationWarning,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        SELLER_TAX_READER,
        REGISTRATION_WARNING_SOURCES,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: SellerTaxReader,
        sources: RegistrationWarningSources,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewSellerRegistrationWarning(gate, { unitOfWork, reader, sources, zone, clock }),
    },
    // Monthly target and seller goal (dashboards v2, phase 2).
    {
      provide: SELLER_GOAL_DEPENDENCIES,
      inject: [UNIT_OF_WORK, SELLER_KPI_READER, SELLER_GOAL_STORE, MARKET_ZONE, CLOCK],
      useFactory: (
        unitOfWork: UnitOfWork,
        reader: SellerKpiReader,
        goals: SellerGoalStore,
        zone: MarketZone,
        clock: Clock,
      ): SellerGoalDependencies => ({ unitOfWork, reader, goals, zone, clock }),
    },
    {
      provide: ViewSellerMonthlyGoal,
      inject: [USE_CASE_GATE, SELLER_GOAL_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: SellerGoalDependencies) =>
        new ViewSellerMonthlyGoal(gate, deps),
    },
    {
      provide: SetSellerMonthlyGoal,
      inject: [USE_CASE_GATE, SELLER_GOAL_DEPENDENCIES, AUDIT_WRITER],
      useFactory: (gate: UseCaseGate, deps: SellerGoalDependencies, audit: AuditWriter) =>
        new SetSellerMonthlyGoal(gate, { ...deps, audit }),
    },
    {
      provide: ViewMarketplaceMonthlyTarget,
      inject: [USE_CASE_GATE, ADMIN_KPI_DEPENDENCIES, SETTINGS_FACADE],
      useFactory: (gate: UseCaseGate, deps: AdminKpiDependencies, settings: SettingsFacade) =>
        new ViewMarketplaceMonthlyTarget(gate, {
          ...deps,
          targets: { marketTarget: (context) => settings.monthlyRevenueTarget(context) },
        }),
    },
    {
      provide: REPORT_SOURCES,
      inject: [
        ORDERING_REPORTING_FACADE,
        CATALOG_FACADE,
        SHIPPING_REPORTING_FACADE,
        SELLERS_FACADE,
      ],
      useFactory: (
        ordering: OrderingReportingFacade,
        catalog: CatalogFacade,
        shipping: ShippingReportingFacade,
        sellers: SellersFacade,
      ): ReportSources => new FacadeReportSources(ordering, catalog, shipping, sellers),
    },
    {
      provide: REPORT_FACTS_DEPENDENCIES,
      inject: [UNIT_OF_WORK, REPORT_SOURCES, FactRecorder, CLOCK],
      useFactory: (
        unitOfWork: UnitOfWork,
        sources: ReportSources,
        recorder: FactRecorder,
        clock: Clock,
      ): ReportFactsDependencies => ({ unitOfWork, sources, recorder, clock }),
    },
    {
      provide: RecordReportFacts,
      inject: [USE_CASE_GATE, REPORT_FACTS_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: ReportFactsDependencies) =>
        new RecordReportFacts(gate, deps),
    },
    {
      provide: ReconcileReportFacts,
      inject: [USE_CASE_GATE, REPORT_FACTS_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: ReportFactsDependencies) =>
        new ReconcileReportFacts(gate, deps),
    },
    {
      provide: BackfillHistory,
      inject: [USE_CASE_GATE, REPORT_FACTS_DEPENDENCIES, BACKFILL_PROGRESS_STORE, FACT_STORE],
      useFactory: (
        gate: UseCaseGate,
        deps: ReportFactsDependencies,
        progress: BackfillProgressStore,
        facts: FactStore,
      ) => new BackfillHistory(gate, { ...deps, progress, facts } satisfies BackfillDependencies),
    },
    {
      provide: ADMIN_KPI_DEPENDENCIES,
      inject: [UNIT_OF_WORK, ADMIN_KPI_READER, MARKET_ZONE, CLOCK],
      useFactory: (
        unitOfWork: UnitOfWork,
        reader: AdminKpiReader,
        zone: MarketZone,
        clock: Clock,
      ): AdminKpiDependencies => ({ unitOfWork, reader, zone, clock }),
    },
    ...[
      ViewMarketplaceFinanceKpis,
      ViewMarketplaceOperationsKpis,
      ViewMarketplaceOrderStatus,
      ViewMarketplaceOrdersByState,
      ViewMarketplaceTopSellers,
      ViewMarketplaceTopCategories,
      ViewMarketplaceOnTimeRate,
      ViewMarketplaceActiveSellers,
      ViewMarketplaceSellerOrders,
      ViewMarketplaceSellerSales,
      ViewMarketplaceTopCategory,
      ViewMarketplacePaidOrders,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, ADMIN_KPI_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: AdminKpiDependencies) => new type(gate, deps),
    })),
    ...[ViewMarketplaceTodaySales, ViewMarketplaceTodayOrders].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, TODAY_READER, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: TodayReader,
        zone: MarketZone,
        clock: Clock,
      ) => new type(gate, { unitOfWork, reader, zone, clock }),
    })),
    // The ledger facts (dashboards v2, phase 1, PR 4).
    {
      provide: LEDGER_SOURCES,
      inject: [COMMISSION_PAYOUTS_REPORTING_FACADE],
      useFactory: (ledger: CommissionPayoutsReportingFacade): LedgerSources =>
        new FacadeLedgerSources(ledger),
    },
    {
      provide: LEDGER_FACTS_DEPENDENCIES,
      inject: [UNIT_OF_WORK, LEDGER_SOURCES, LedgerRecorder, CLOCK, BACKFILL_PROGRESS_STORE],
      useFactory: (
        unitOfWork: UnitOfWork,
        sources: LedgerSources,
        recorder: LedgerRecorder,
        clock: Clock,
        progress: BackfillProgressStore,
      ): LedgerBackfillDependencies => ({ unitOfWork, sources, recorder, clock, progress }),
    },
    {
      provide: RecordLedgerFacts,
      inject: [USE_CASE_GATE, LEDGER_FACTS_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: LedgerFactsDependencies) =>
        new RecordLedgerFacts(gate, deps),
    },
    {
      provide: BackfillLedger,
      inject: [USE_CASE_GATE, LEDGER_FACTS_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: LedgerBackfillDependencies) =>
        new BackfillLedger(gate, deps),
    },
    // The delivery costs (delivery cost report, PR 1.3).
    {
      provide: DELIVERY_COST_SOURCES,
      inject: [
        ORDERING_REPORTING_FACADE,
        SHIPPING_REPORTING_FACADE,
        COMMISSION_PAYOUTS_REPORTING_FACADE,
      ],
      useFactory: (
        ordering: OrderingReportingFacade,
        shipping: ShippingReportingFacade,
        ledger: CommissionPayoutsReportingFacade,
      ): DeliveryCostSources => new FacadeDeliveryCostSources(ordering, shipping, ledger),
    },
    // Net revenue per order (PR 2.1). The delivery and ledger writers add the orders up again; the
    // subscribers, the nightly check and the backfill that read the other owners are PR 2.2.
    {
      provide: ORDER_NET_REVENUE_SOURCES,
      inject: [
        ORDERING_REPORTING_FACADE,
        COMMISSION_PAYOUTS_REPORTING_FACADE,
        PROMOTIONS_REPORTING_FACADE,
        PAYMENTS_REPORTING_FACADE,
        WALLET_REPORTING_FACADE,
      ],
      useFactory: (
        ordering: OrderingReportingFacade,
        ledger: CommissionPayoutsReportingFacade,
        promotions: PromotionsReportingFacade,
        payments: PaymentsReportingFacade,
        wallet: WalletReportingFacade,
      ): OrderNetRevenueSources =>
        new FacadeOrderNetRevenueSources(ordering, ledger, promotions, payments, wallet),
    },
    {
      provide: ORDER_NET_REVENUE_DEPENDENCIES,
      inject: [
        UNIT_OF_WORK,
        ORDER_NET_REVENUE_SOURCES,
        OrderNetRevenueRecorder,
        PlatformCreditRecorder,
        CLOCK,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        sources: OrderNetRevenueSources,
        orders: OrderNetRevenueRecorder,
        credits: PlatformCreditRecorder,
        clock: Clock,
      ): OrderNetRevenueDependencies => ({ unitOfWork, sources, orders, credits, clock }),
    },
    {
      provide: RecordNetRevenue,
      inject: [USE_CASE_GATE, ORDER_NET_REVENUE_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: OrderNetRevenueDependencies) =>
        new RecordNetRevenue(gate, deps),
    },
    {
      provide: ReconcileNetRevenue,
      inject: [
        USE_CASE_GATE,
        ORDER_NET_REVENUE_DEPENDENCIES,
        ORDER_NET_REVENUE_STORE,
        MARKET_ZONE,
        LEDGER_FACTS_DEPENDENCIES,
      ],
      useFactory: (
        gate: UseCaseGate,
        deps: OrderNetRevenueDependencies,
        store: OrderNetRevenueStore,
        zone: MarketZone,
        ledger: LedgerFactsDependencies,
      ) => {
        const all: NetRevenueReconcileDependencies = { ...deps, store, zone, ledger };
        return new ReconcileNetRevenue(gate, all);
      },
    },
    {
      provide: BackfillNetRevenue,
      inject: [USE_CASE_GATE, ORDER_NET_REVENUE_DEPENDENCIES, BACKFILL_PROGRESS_STORE],
      useFactory: (
        gate: UseCaseGate,
        deps: OrderNetRevenueDependencies,
        progress: BackfillProgressStore,
      ) => {
        const all: NetRevenueBackfillDependencies = { ...deps, progress };
        return new BackfillNetRevenue(gate, all);
      },
    },
    {
      provide: DELIVERY_COSTS_DEPENDENCIES,
      inject: [
        UNIT_OF_WORK,
        DELIVERY_COST_SOURCES,
        DELIVERY_COST_STORE,
        DeliveryCostRecorder,
        CLOCK,
        BACKFILL_PROGRESS_STORE,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        sources: DeliveryCostSources,
        store: DeliveryCostStore,
        recorder: DeliveryCostRecorder,
        clock: Clock,
        progress: BackfillProgressStore,
      ): DeliveryBackfillDependencies => ({
        unitOfWork,
        sources,
        store,
        recorder,
        clock,
        progress,
      }),
    },
    {
      provide: RecordDeliveryCosts,
      inject: [USE_CASE_GATE, DELIVERY_COSTS_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: DeliveryCostsDependencies) =>
        new RecordDeliveryCosts(gate, deps),
    },
    // What confirmed courier invoices say those deliveries cost (PR 3.3).
    {
      provide: COURIER_INVOICE_SOURCES,
      inject: [SHIPPING_REPORTING_FACADE],
      useFactory: (shipping: ShippingReportingFacade): CourierInvoiceSources =>
        new FacadeCourierInvoiceSources(shipping),
    },
    {
      provide: COURIER_INVOICES_DEPENDENCIES,
      // Holds the backfill's progress store as well, from the delivery costs' dependencies.
      inject: [DELIVERY_COSTS_DEPENDENCIES, COURIER_INVOICE_SOURCES, COURIER_INVOICE_STORE],
      useFactory: (
        deps: DeliveryBackfillDependencies,
        invoiceSources: CourierInvoiceSources,
        invoiceStore: CourierInvoiceStore,
      ): DeliveryBackfillDependencies & InvoiceTaxBackfillDependencies => ({
        ...deps,
        invoiceSources,
        invoiceStore,
      }),
    },
    ...[RecordCourierInvoice, SyncCourierInvoices, ReconcileDeliveryCosts].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, COURIER_INVOICES_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: CourierInvoicesDependencies) => new type(gate, deps),
    })),
    {
      provide: BackfillDeliveryCosts,
      inject: [USE_CASE_GATE, COURIER_INVOICES_DEPENDENCIES],
      useFactory: (
        gate: UseCaseGate,
        deps: DeliveryBackfillDependencies & InvoiceTaxBackfillDependencies,
      ) => new BackfillDeliveryCosts(gate, deps),
    },
    // The delivery cost report (PR 1.4): its page, the dashboard card and the export.
    {
      provide: DELIVERY_REPORT_LABELS,
      inject: [SELLERS_FACADE, ORDERING_REPORTING_FACADE],
      useFactory: (sellers: SellersFacade, ordering: OrderingReportingFacade): DeliveryListLabels =>
        new FacadeDeliveryReportLabels(sellers, ordering),
    },
    {
      provide: DELIVERY_REPORT_DEPENDENCIES,
      inject: [UNIT_OF_WORK, DELIVERY_REPORT_READER, MARKET_ZONE, CLOCK],
      useFactory: (
        unitOfWork: UnitOfWork,
        reader: DeliveryReportReader,
        zone: MarketZone,
        clock: Clock,
      ): DeliveryReportDependencies => ({ unitOfWork, reader, zone, clock }),
    },
    ...[ViewMarketplaceDeliveryCosts, ViewMarketplaceDeliveryResult].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, DELIVERY_REPORT_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: DeliveryReportDependencies) => new type(gate, deps),
    })),
    {
      provide: ViewDeliveryReport,
      inject: [USE_CASE_GATE, DELIVERY_REPORT_DEPENDENCIES, DELIVERY_REPORT_LABELS],
      useFactory: (
        gate: UseCaseGate,
        deps: DeliveryReportDependencies,
        labels: DeliveryReportLabels,
      ) => new ViewDeliveryReport(gate, { ...deps, labels }),
    },
    {
      provide: ExportDeliveryReport,
      inject: [
        USE_CASE_GATE,
        DELIVERY_REPORT_DEPENDENCIES,
        DELIVERY_REPORT_LABELS,
        AUDIT_WRITER,
        SHEET_WRITER,
      ],
      useFactory: (
        gate: UseCaseGate,
        deps: DeliveryReportDependencies,
        labels: DeliveryReportLabels,
        audit: AuditWriter,
        sheetWriter: SheetWriter,
      ) => new ExportDeliveryReport(gate, { ...deps, labels, audit, sheetWriter }),
    },
    // The Deliveries list of the same page (PR 2.3) and its file.
    {
      provide: DeliveryCostsViewProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new DeliveryCostsViewProbe(gate),
    },
    ...[ListDeliveries, ExportDeliveries].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        DELIVERY_REPORT_DEPENDENCIES,
        DELIVERY_LIST_READER,
        MARKET_REGIONS,
        DELIVERY_REPORT_LABELS,
        DeliveryCostsViewProbe,
        SHEET_WRITER,
        AUDIT_WRITER,
      ],
      useFactory: (
        gate: UseCaseGate,
        { unitOfWork, reader: report, zone, clock }: DeliveryReportDependencies,
        reader: DeliveryListReader,
        regions: MarketRegions,
        labels: DeliveryListLabels,
        costsProbe: DeliveryCostsViewProbe,
        sheetWriter: SheetWriter,
        audit: AuditWriter,
      ) => {
        const deps: DeliveryExportDependencies = {
          unitOfWork,
          report,
          zone,
          regions,
          clock,
          reader,
          labels,
          costsProbe,
          sheetWriter,
          audit,
        };
        return new type(gate, deps);
      },
    })),
    {
      provide: LEDGER_KPI_DEPENDENCIES,
      inject: [UNIT_OF_WORK, LEDGER_KPI_READER, MARKET_ZONE, CLOCK],
      useFactory: (
        unitOfWork: UnitOfWork,
        reader: LedgerKpiReader,
        zone: MarketZone,
        clock: Clock,
      ): LedgerKpiDependencies => ({ unitOfWork, reader, zone, clock }),
    },
    {
      provide: ViewSellerNetEarnings,
      inject: [USE_CASE_GATE, LEDGER_KPI_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: LedgerKpiDependencies) =>
        new ViewSellerNetEarnings(gate, deps),
    },
    // The net revenue figure (net revenue, PR 3.1).
    {
      provide: NET_REVENUE_KPI_DEPENDENCIES,
      inject: [
        UNIT_OF_WORK,
        NET_REVENUE_KPI_READER,
        LEDGER_KPI_READER,
        MARKET_ZONE,
        CLOCK,
        PAYMENTS_REPORTING_FACADE,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        reader: NetRevenueKpiReader,
        ledger: LedgerKpiReader,
        zone: MarketZone,
        clock: Clock,
        accountFees: PaymentsReportingFacade,
      ): NetRevenueKpiDependencies => ({ unitOfWork, reader, ledger, zone, clock, accountFees }),
    },
    ...[ViewMarketplaceNetRevenueBreakdown, ViewMarketplaceCommission].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, NET_REVENUE_KPI_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: NetRevenueKpiDependencies) => new type(gate, deps),
    })),
    // The results of one marketing campaign (marketing plan PR 4.4).
    {
      provide: CAMPAIGN_SOURCES,
      inject: [MARKETING_REPORT_FACADE],
      useFactory: (marketing: MarketingReportFacade): CampaignSources =>
        new FacadeCampaignSources(marketing),
    },
    {
      provide: CAMPAIGN_REPORT_DEPENDENCIES,
      inject: [
        CAMPAIGN_REPORT_READER,
        MARKETING_READER,
        CAMPAIGN_SOURCES,
        NET_REVENUE_KPI_DEPENDENCIES,
      ],
      useFactory: (
        reader: CampaignReportReader,
        uses: MarketingReader,
        sources: CampaignSources,
        { reader: netRevenue, ledger, unitOfWork, zone, clock }: NetRevenueKpiDependencies,
      ): CampaignMarginDependencies => ({
        unitOfWork,
        reader,
        uses,
        sources,
        zone,
        clock,
        netRevenue,
        ledger,
      }),
    },
    ...[ViewCampaignResults, ViewCampaignMargin].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, CAMPAIGN_REPORT_DEPENDENCIES],
      useFactory: (gate: UseCaseGate, deps: CampaignMarginDependencies) => new type(gate, deps),
    })),
    // The shopping funnel (dashboards v2, phase 2): the nightly snapshot and its read.
    {
      provide: ENGAGEMENT_SOURCES,
      inject: [ORDERING_REPORTING_FACADE, ENGAGEMENT_FACADE],
      useFactory: (
        ordering: OrderingReportingFacade,
        engagement: EngagementFacade,
      ): EngagementSources => new FacadeEngagementSources(ordering, engagement),
    },
    {
      provide: SnapshotDailyEngagement,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ENGAGEMENT_STORE,
        ENGAGEMENT_SOURCES,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: EngagementStore,
        sources: EngagementSources,
        zone: MarketZone,
        clock: Clock,
      ) => new SnapshotDailyEngagement(gate, { unitOfWork, store, sources, zone, clock }),
    },
    ...[ViewMarketplaceShoppingFunnel, ViewMarketplaceViewersWhoPaid].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ENGAGEMENT_STORE, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: EngagementStore,
        zone: MarketZone,
        clock: Clock,
      ) => new type(gate, { unitOfWork, store, zone, clock }),
    })),
    // Guest sign-up PR 1.2: the daily roll-up of where accounts were created.
    {
      provide: GUEST_SIGN_UP_SOURCES,
      inject: [IDENTITY_SIGN_UP_SOURCES, ORDERING_REPORTING_FACADE],
      useFactory: (
        identity: SignUpSourcesFacade,
        ordering: OrderingReportingFacade,
      ): GuestSignUpSources => new FacadeGuestSignUpSources(identity, ordering),
    },
    {
      provide: RollUpGuestSignUps,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, GUEST_SIGN_UP_STORE, GUEST_SIGN_UP_SOURCES, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: GuestSignUpStore,
        sources: GuestSignUpSources,
        clock: Clock,
      ) => new RollUpGuestSignUps(gate, { unitOfWork, store, sources, clock }),
    },
    {
      provide: SIGN_UP_TEST_SOURCE,
      inject: [ENGAGEMENT_FACADE],
      useFactory: (engagement: EngagementFacade): SignUpTestSource =>
        new FacadeSignUpTestSource(engagement),
    },
    {
      provide: ViewMarketplaceGuestSignUps,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, GUEST_SIGN_UP_STORE, SIGN_UP_TEST_SOURCE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: GuestSignUpStore,
        source: SignUpTestSource,
        clock: Clock,
      ) => new ViewMarketplaceGuestSignUps(gate, { unitOfWork, store, source, clock }),
    },
    // Seller sign-up 4.2: the hourly sync of the seller sign-ups and the funnel's read.
    {
      provide: SELLER_SIGN_UP_SOURCES,
      inject: [IDENTITY_SELLER_SIGN_UP_JOURNEYS, SELLER_SETUP_PROGRESS, CATALOG_FACADE],
      useFactory: (
        identity: SellerSignUpJourneysFacade,
        sellers: SellerSetupProgressReader,
        catalog: CatalogFacade,
      ): SellerSignUpSources => new FacadeSellerSignUpSources(identity, sellers, catalog),
    },
    {
      provide: SyncSellerSignUps,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SELLER_SIGN_UP_STORE, SELLER_SIGN_UP_SOURCES, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: SellerSignUpStore,
        sources: SellerSignUpSources,
        clock: Clock,
      ) => new SyncSellerSignUps(gate, { unitOfWork, store, sources, clock }),
    },
    {
      provide: ViewMarketplaceSellerSignUps,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SELLER_SIGN_UP_STORE, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: SellerSignUpStore,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplaceSellerSignUps(gate, { unitOfWork, reader, zone, clock }),
    },
    // Zero-result searches (dashboards v2, phase 2): the nightly snapshot and its read.
    {
      provide: SEARCH_SOURCES,
      inject: [SEARCH_REPORTING_FACADE, ENGAGEMENT_FACADE],
      useFactory: (search: SearchReportingFacade, engagement: EngagementFacade): SearchSources =>
        new FacadeSearchSources(search, engagement),
    },
    {
      provide: SnapshotDailySearches,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SEARCH_STORE, SEARCH_SOURCES, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: SearchStore,
        sources: SearchSources,
        zone: MarketZone,
        clock: Clock,
      ) => new SnapshotDailySearches(gate, { unitOfWork, store, sources, zone, clock }),
    },
    {
      provide: ViewMarketplaceZeroResultSearches,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SEARCH_STORE, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: SearchStore,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplaceZeroResultSearches(gate, { unitOfWork, store, zone, clock }),
    },
    // The discount cost (dashboards v2, phase 2): read from promotions at request time.
    {
      provide: DISCOUNT_SOURCES,
      inject: [
        PROMOTIONS_REPORTING_FACADE,
        COMMISSION_PAYOUTS_REPORTING_FACADE,
        WALLET_REPORTING_FACADE,
      ],
      useFactory: (
        promotions: PromotionsReportingFacade,
        ledger: CommissionPayoutsReportingFacade,
        wallet: WalletReportingFacade,
      ): DiscountSources => new FacadeDiscountSources(promotions, ledger, wallet),
    },
    {
      provide: ViewMarketplaceDiscountCost,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        MARKETING_READER,
        DISCOUNT_SOURCES,
        ADMIN_KPI_READER,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: MarketingReader,
        sources: DiscountSources,
        sales: AdminKpiReader,
        zone: MarketZone,
        clock: Clock,
      ) =>
        new ViewMarketplaceDiscountCost(gate, { unitOfWork, reader, sources, sales, zone, clock }),
    },
    // Analytics > Marketing (marketing plan PR 0.8): what each discount did, and the new buyers.
    {
      provide: MARKETING_SOURCES,
      inject: [PROMOTIONS_REPORTING_FACADE, ORDERING_REPORTING_FACADE],
      useFactory: (
        promotions: PromotionsReportingFacade,
        ordering: OrderingReportingFacade,
      ): MarketingSources => new FacadeMarketingSources(promotions, ordering),
    },
    {
      provide: ViewMarketplaceCoupons,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        MARKETING_READER,
        DISCOUNT_SOURCES,
        MARKETING_SOURCES,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: MarketingReader,
        sources: DiscountSources,
        coupons: MarketingSources,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplaceCoupons(gate, { unitOfWork, reader, sources, coupons, zone, clock }),
    },
    {
      provide: ViewMarketplaceFriendReferrals,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        MARKETING_READER,
        MARKETING_SOURCES,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: MarketingReader,
        sources: MarketingSources,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplaceFriendReferrals(gate, { unitOfWork, reader, sources, zone, clock }),
    },
    {
      provide: ViewMarketplaceShopReferrals,
      inject: [USE_CASE_GATE, CAMPAIGN_SOURCES, DISCOUNT_SOURCES, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        sources: CampaignSources,
        rewards: DiscountSources,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplaceShopReferrals(gate, { sources, rewards, zone, clock }),
    },
    {
      provide: ViewMarketplacePointsProgram,
      inject: [USE_CASE_GATE, LOYALTY_REPORT_FACADE, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        loyalty: LoyaltyReportFacade,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplacePointsProgram(gate, { loyalty, zone, clock }),
    },
    {
      provide: ViewMarketplaceCampaignLinkSales,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        CAMPAIGN_REPORT_READER,
        ADMIN_KPI_READER,
        CAMPAIGN_SOURCES,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: CampaignReportReader,
        sales: AdminKpiReader,
        sources: CampaignSources,
        zone: MarketZone,
        clock: Clock,
      ) =>
        new ViewMarketplaceCampaignLinkSales(gate, {
          unitOfWork,
          reader,
          sales,
          sources,
          zone,
          clock,
        }),
    },
    {
      provide: ViewMarketplaceNewBuyers,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        MARKETING_READER,
        MARKETING_SOURCES,
        CAMPAIGN_SOURCES,
        CAMPAIGN_REPORT_READER,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: MarketingReader,
        sources: MarketingSources,
        origins: CampaignSources,
        orders: CampaignReportReader,
        zone: MarketZone,
        clock: Clock,
      ) =>
        new ViewMarketplaceNewBuyers(gate, {
          unitOfWork,
          reader,
          sources,
          origins,
          orders,
          zone,
          clock,
        }),
    },
    {
      provide: ViewMarketplaceRunningDiscounts,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        MARKETING_READER,
        MARKETING_SOURCES,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        reader: MarketingReader,
        sources: MarketingSources,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplaceRunningDiscounts(gate, { unitOfWork, reader, sources, zone, clock }),
    },
    {
      provide: DISCOUNT_USE_SOURCES,
      inject: [PROMOTIONS_REPORTING_FACADE, ORDERING_REPORTING_FACADE],
      useFactory: (
        promotions: PromotionsReportingFacade,
        ordering: OrderingReportingFacade,
      ): DiscountUseSources => new FacadeDiscountUseSources(promotions, ordering),
    },
    ...[SyncDiscountUses, BackfillDiscountUses].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        DISCOUNT_USE_SOURCES,
        DISCOUNT_USE_STORE,
        BACKFILL_PROGRESS_STORE,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        sources: DiscountUseSources,
        store: DiscountUseStore,
        progress: BackfillProgressStore,
        zone: MarketZone,
        clock: Clock,
      ) => {
        const deps: DiscountUsesDependencies = {
          unitOfWork,
          sources,
          store,
          progress,
          zone,
          clock,
        };
        return new type(gate, deps);
      },
    })),
    // Abandoned carts (dashboards v2, phase 2): the nightly snapshot and its read.
    {
      provide: ABANDONED_CART_SOURCES,
      inject: [CART_REPORTING_FACADE],
      useFactory: (cart: CartReportingFacade): AbandonedCartSources =>
        new FacadeAbandonedCartSources(cart),
    },
    {
      provide: SnapshotAbandonedCarts,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ABANDONED_CARTS_STORE,
        ABANDONED_CART_SOURCES,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: AbandonedCartsStore,
        sources: AbandonedCartSources,
        zone: MarketZone,
        clock: Clock,
      ) => new SnapshotAbandonedCarts(gate, { unitOfWork, store, sources, zone, clock }),
    },
    {
      provide: ViewMarketplaceAbandonedCarts,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ABANDONED_CARTS_STORE, MARKET_ZONE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        store: AbandonedCartsStore,
        zone: MarketZone,
        clock: Clock,
      ) => new ViewMarketplaceAbandonedCarts(gate, { unitOfWork, store, zone, clock }),
    },
    {
      provide: REVIEW_SOURCES,
      inject: [REVIEWS_FACADE],
      useFactory: (reviews: ReviewsFacade): ReviewSources => new FacadeReviewSources(reviews),
    },
    {
      provide: ViewMarketplaceReviews,
      inject: [USE_CASE_GATE, REVIEW_SOURCES, MARKET_ZONE, CLOCK],
      useFactory: (gate: UseCaseGate, sources: ReviewSources, zone: MarketZone, clock: Clock) =>
        new ViewMarketplaceReviews(gate, { sources, zone, clock }),
    },
    {
      provide: REPORTING_KPI_FACADE,
      inject: [
        ViewMarketplaceOperationsKpis,
        ViewMarketplaceFinanceKpis,
        ViewMarketplaceTopSellers,
        ViewMarketplaceTopCategories,
        ViewSellerNetEarnings,
        ViewMarketplaceOrderStatus,
        ViewMarketplaceOrdersByState,
        ViewMarketplaceMonthlyTarget,
        ViewMarketplaceShoppingFunnel,
        ViewMarketplaceReviews,
        ViewMarketplaceGuestSignUps,
        ViewMarketplaceZeroResultSearches,
        ViewMarketplaceDiscountCost,
        ViewMarketplaceAbandonedCarts,
        ViewMarketplaceDeliveryCosts,
        ViewMarketplaceOnTimeRate,
        ViewMarketplaceActiveSellers,
        ViewMarketplaceViewersWhoPaid,
        ViewMarketplaceTopCategory,
        ViewMarketplaceDeliveryResult,
        ViewMarketplacePaidOrders,
        ViewMarketplaceNetRevenueBreakdown,
        ViewMarketplaceCommission,
        ViewMarketplaceTodaySales,
        ViewMarketplaceTodayOrders,
        ViewMarketplaceNewBuyers,
        ViewMarketplaceRunningDiscounts,
        ViewMarketplaceCoupons,
        ViewMarketplaceCampaignLinkSales,
        ViewMarketplaceFriendReferrals,
        ViewMarketplaceShopReferrals,
        ViewMarketplacePointsProgram,
        ViewMarketplaceSellerOrders,
        ViewMarketplaceSellerSales,
        ViewMarketplaceSellerSignUps,
        ViewMarketplaceOwnTax,
        MARKET_ZONE,
        CLOCK,
      ],
      useFactory: (
        operations: ViewMarketplaceOperationsKpis,
        finance: ViewMarketplaceFinanceKpis,
        topSellers: ViewMarketplaceTopSellers,
        topCategories: ViewMarketplaceTopCategories,
        netEarnings: ViewSellerNetEarnings,
        orderStatus: ViewMarketplaceOrderStatus,
        ordersByState: ViewMarketplaceOrdersByState,
        monthlyTarget: ViewMarketplaceMonthlyTarget,
        shoppingFunnel: ViewMarketplaceShoppingFunnel,
        reviews: ViewMarketplaceReviews,
        guestSignUps: ViewMarketplaceGuestSignUps,
        zeroResultSearches: ViewMarketplaceZeroResultSearches,
        discountCost: ViewMarketplaceDiscountCost,
        abandonedCarts: ViewMarketplaceAbandonedCarts,
        deliveryCosts: ViewMarketplaceDeliveryCosts,
        onTimeRate: ViewMarketplaceOnTimeRate,
        activeSellers: ViewMarketplaceActiveSellers,
        viewersWhoPaid: ViewMarketplaceViewersWhoPaid,
        topCategory: ViewMarketplaceTopCategory,
        deliveryResult: ViewMarketplaceDeliveryResult,
        paidOrders: ViewMarketplacePaidOrders,
        netRevenueBreakdown: ViewMarketplaceNetRevenueBreakdown,
        commission: ViewMarketplaceCommission,
        todaySales: ViewMarketplaceTodaySales,
        todayOrders: ViewMarketplaceTodayOrders,
        newBuyers: ViewMarketplaceNewBuyers,
        runningDiscounts: ViewMarketplaceRunningDiscounts,
        coupons: ViewMarketplaceCoupons,
        campaignLinkSales: ViewMarketplaceCampaignLinkSales,
        friendReferrals: ViewMarketplaceFriendReferrals,
        shopReferrals: ViewMarketplaceShopReferrals,
        pointsProgram: ViewMarketplacePointsProgram,
        sellerOrders: ViewMarketplaceSellerOrders,
        sellerSales: ViewMarketplaceSellerSales,
        sellerSignUps: ViewMarketplaceSellerSignUps,
        ownTax: ViewMarketplaceOwnTax,
        zone: MarketZone,
        clock: Clock,
      ) =>
        new ReportingKpiFacadeImplementation(
          operations,
          finance,
          topSellers,
          topCategories,
          netEarnings,
          orderStatus,
          ordersByState,
          monthlyTarget,
          shoppingFunnel,
          reviews,
          guestSignUps,
          zeroResultSearches,
          discountCost,
          abandonedCarts,
          deliveryCosts,
          {
            onTimeRate,
            activeSellers,
            viewersWhoPaid,
            topCategory,
            deliveryResult,
            paidOrders,
            ownTax,
          },
          { breakdown: netRevenueBreakdown, commission },
          { sales: todaySales, orders: todayOrders },
          {
            newBuyers,
            runningDiscounts,
            coupons,
            campaignLinkSales,
            friendReferrals,
            shopReferrals,
            pointsProgram,
          },
          { orders: sellerOrders, sales: sellerSales },
          sellerSignUps,
          { zone, clock },
        ),
    },
    registerSubscriptionsFrom(
      'reporting',
      [
        RecordReportFacts,
        RecordLedgerFacts,
        RecordDeliveryCosts,
        RecordCourierInvoice,
        RecordNetRevenue,
      ],
      (
        record: RecordReportFacts,
        ledger: RecordLedgerFacts,
        deliveryCosts: RecordDeliveryCosts,
        courierInvoices: RecordCourierInvoice,
        netRevenue: RecordNetRevenue,
      ) => [
        ...reportFactsSubscriptions(record),
        ...ledgerFactsSubscriptions(ledger),
        ...deliveryCostsSubscriptions(deliveryCosts),
        ...courierInvoicesSubscriptions(courierInvoices),
        ...netRevenueSubscriptions(netRevenue),
      ],
    ),
    registerJobsFrom(
      'reporting',
      [
        ReconcileReportFacts,
        BackfillHistory,
        BackfillLedger,
        SnapshotDailyEngagement,
        SnapshotDailySearches,
        SnapshotAbandonedCarts,
        ReconcileDeliveryCosts,
        BackfillDeliveryCosts,
        SyncCourierInvoices,
        SyncDiscountUses,
        BackfillDiscountUses,
        ReconcileNetRevenue,
        BackfillNetRevenue,
      ],
      (
        reconcile: ReconcileReportFacts,
        backfill: BackfillHistory,
        ledger: BackfillLedger,
        engagement: SnapshotDailyEngagement,
        searches: SnapshotDailySearches,
        abandoned: SnapshotAbandonedCarts,
        reconcileDeliveries: ReconcileDeliveryCosts,
        backfillDeliveries: BackfillDeliveryCosts,
        syncInvoices: SyncCourierInvoices,
        syncDiscounts: SyncDiscountUses,
        backfillDiscounts: BackfillDiscountUses,
        reconcileNet: ReconcileNetRevenue,
        backfillNet: BackfillNetRevenue,
      ) => [
        reconcileReportFactsJob(reconcile),
        backfillHistoryJob(backfill),
        backfillLedgerJob(ledger),
        snapshotDailyEngagementJob(engagement),
        snapshotDailySearchesJob(searches),
        snapshotAbandonedCartsJob(abandoned),
        reconcileDeliveryCostsJob(reconcileDeliveries),
        backfillDeliveryCostsJob(backfillDeliveries),
        syncCourierInvoicesJob(syncInvoices),
        ...discountUsesJobs(syncDiscounts, backfillDiscounts),
        reconcileNetRevenueJob(reconcileNet),
        backfillNetRevenueJob(backfillNet),
      ],
    ),
    registerJobsFrom(
      'reporting',
      [BuildMonthEnds, PurgeMonthEnds],
      (build: BuildMonthEnds, purge: PurgeMonthEnds) => [
        buildMonthEndsJob(build),
        purgeMonthEndsJob(purge),
      ],
    ),
    registerJobsFrom('reporting', [RollUpGuestSignUps], (rollUp: RollUpGuestSignUps) => [
      rollUpGuestSignUpsJob(rollUp),
    ]),
    registerJobsFrom('reporting', [SyncSellerSignUps], (sync: SyncSellerSignUps) => [
      syncSellerSignUpsJob(sync),
    ]),
  ],
  exports: [REPORTING_KPI_FACADE],
})
export class ReportingModule {}
