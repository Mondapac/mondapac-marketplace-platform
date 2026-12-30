import { Module } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { ListsModule, registerLists } from '../lists';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { CONNECTIONS, type Connections } from '../../platform/connections/connections';
import { MarketMapFiles } from '../../platform/market-config/market-map-files';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../platform/market-config/service-area-reader';
import {
  CATALOG_BRAND_READ,
  CATALOG_INDEX_FACADE,
  type CatalogIndexFacade,
  CATALOG_CATEGORY_PROPOSAL_DECIDE,
  CATALOG_PRODUCT_VIEW,
  CATALOG_SELLER_OFFERS_FACADE,
  CATALOG_WORK_QUEUE_FACADE,
  CatalogModule,
  type CatalogSellerOffersFacade,
  type CatalogWorkQueueFacade,
} from '../catalog';
import {
  CERTIFICATION_PRODUCT_CERTIFICATE_VIEW,
  CERTIFICATION_SELLER_CERTIFICATE_VIEW,
  CERTIFICATION_WORK_QUEUE_FACADE,
  CertificationModule,
  type CertificationWorkQueueFacade,
} from '../certification';
import {
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
  COMMISSION_PAYOUTS_WORK_QUEUE_FACADE,
  CommissionPayoutsModule,
  type CommissionPayoutsWorkQueueFacade,
} from '../commission-payouts';
import {
  ACCOUNT_DELETION_REQUESTS_VIEW,
  CUSTOMERS_WORK_QUEUE_FACADE,
  CustomersModule,
  type CustomersWorkQueueFacade,
} from '../customers';
import { IDENTITY_FACADE, IdentityModule, type IdentityFacade } from '../identity';
import {
  MARKETING_REPORT_FACADE,
  MARKETING_SELLER_REFERRAL_VIEW,
  MarketingModule,
  type MarketingReportFacade,
} from '../marketing';
import {
  ORDERING_ORDER_VIEW,
  ORDERING_SELLER_ORDER_VIEW,
  ORDERING_WORK_QUEUE_FACADE,
  OrderingModule,
  type OrderingWorkQueueFacade,
} from '../ordering';
import {
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  FAILED_WEBHOOK_STALE_MINUTES,
  PAYMENTS_STRIPE_EVENT_VIEW,
  PAYMENTS_PAYOUT_ACCOUNT_VIEW,
  PAYMENTS_WORK_QUEUE_FACADE,
  PaymentsModule,
  type PaymentsWorkQueueFacade,
} from '../payments';
import {
  PRICING_PRICE_HOLD_VIEW,
  PRICING_WORK_QUEUE_FACADE,
  PricingModule,
  type PricingWorkQueueFacade,
} from '../pricing';
import {
  REVIEWS_MODERATION_QUEUE,
  REVIEWS_SELLER_VIEW,
  REVIEWS_WORK_QUEUE_FACADE,
  ReviewsModule,
  type ReviewsWorkQueueFacade,
} from '../reviews';
import {
  SECURITY_VIEW,
  SECURITY_WORK_QUEUE_FACADE,
  SecurityModule,
  type SecurityWorkQueueFacade,
} from '../security';
import {
  SELLERS_FACADE,
  SELLERS_BUSINESS_ACTIVITY_MANAGE,
  SELLERS_TAX_REGISTRATION_VIEW,
  SELLERS_SELLER_VIEW,
  type SellersFacade,
  SELLERS_WORK_QUEUE_FACADE,
  SellersModule,
  type SellersWorkQueueFacade,
} from '../sellers';
import {
  PROMOTIONS_PROMOTION_MANAGE,
  PROMOTIONS_REFERRAL_VIEW,
  PROMOTIONS_REPORTING_FACADE,
  PromotionsModule,
  type PromotionsReportingFacade,
} from '../promotions';
import { REPORTING_KPI_FACADE, ReportingModule, type ReportingKpiFacade } from '../reporting';
import { SEARCH_SUPPLY_FACADE, SearchModule, type SearchSupplyFacade } from '../search';
import {
  SYSTEM_REQUESTS_REQUEST_VIEW,
  SYSTEM_REQUESTS_WORK_QUEUE_FACADE,
  SystemRequestsModule,
  type SystemRequestsWorkQueueFacade,
} from '../system-requests';
import {
  WALLET_CREDIT_VIEW,
  WALLET_WORK_QUEUE_FACADE,
  WalletModule,
  type WalletWorkQueueFacade,
} from '../wallet';
import { VIEWER_PERMISSIONS, type ViewerPermissions } from './application/ports/viewer-permissions';
import { ViewAdminAhead } from './application/use-cases/view-admin-ahead.use-case';
import {
  ViewAdminWorkQueue,
  type DashboardDependencies,
} from './application/use-cases/view-admin-work-queue.use-case';
import {
  KPI_TIMEOUT_MS,
  ViewAdminKpis,
  type AdminKpisDependencies,
} from './application/use-cases/view-admin-kpis.use-case';
import { SELLER_MAP_SOURCE, type SellerMapSource } from './application/ports/seller-map-source';
import { STREET_MAP_SOURCE, type StreetMapSource } from './application/ports/street-map-source';
import { DASHBOARD_LISTS } from './application/saved-filters/list-definitions';
import { SELLER_MAP_TIMEOUT_MS } from './application/seller-map-flow';
import { ExportMapPostcodes } from './application/use-cases/export-map-postcodes.use-case';
import { ExportMapSellers } from './application/use-cases/export-map-sellers.use-case';
import { ListMapPostcodes } from './application/use-cases/list-map-postcodes.use-case';
import { ListMapSellers } from './application/use-cases/list-map-sellers.use-case';
import { ViewMapFilters } from './application/use-cases/view-map-filters.use-case';
import { OpenMapPostcode } from './application/use-cases/open-seller-map-postcode.use-case';
import { ViewSellerMapCoverage } from './application/use-cases/view-seller-map-coverage.use-case';
import { ViewSellerMapTotals } from './application/use-cases/view-seller-map-totals.use-case';
import { ViewStreetMap } from './application/use-cases/view-street-map.use-case';
import {
  NOW_TIMEOUT_MS,
  ViewAdminNow,
  type AdminNowDependencies,
} from './application/use-cases/view-admin-now.use-case';
import { ViewSellerTasks } from './application/use-cases/view-seller-tasks.use-case';
import { WorkQueueCache } from './application/work-queue-cache';
import { WORK_QUEUE_TIMEOUT_MS } from './application/work-queue-flow';
import {
  checkWorkQueueSources,
  WORK_QUEUE_SOURCES,
  type WorkQueueSource,
} from './application/work-queue-source';
import { IdentityViewerPermissions } from './infrastructure/identity-viewer-permissions';
import { ConnectionStreetMapSource } from './infrastructure/connection-street-map-source';
import { MarketSellerMapSource } from './infrastructure/market-seller-map-source';
import { AdminDashboardController } from './presentation/admin-dashboard.controller';
import { SellerMapCoverageController } from './presentation/seller-map-coverage.controller';
import { SellerMapListController } from './presentation/seller-map-list.controller';
import { SellerMapController } from './presentation/seller-map.controller';
import { SellerDashboardController } from './presentation/seller-dashboard.controller';

/** The age limit of a failed payment or payout (design section 2: every item over 1 hour). */
const FAILED_ITEM_STALE_AFTER_MINUTES = 60;

/** The owners' facades the work-queue sources are bound to. */
export interface WorkQueueOwners {
  readonly ordering: OrderingWorkQueueFacade;
  readonly catalog: CatalogWorkQueueFacade;
  readonly pricing: PricingWorkQueueFacade;
  readonly sellers: SellersWorkQueueFacade;
  readonly security: SecurityWorkQueueFacade;
  readonly certification: CertificationWorkQueueFacade;
  readonly payments: PaymentsWorkQueueFacade;
  readonly commissionPayouts: CommissionPayoutsWorkQueueFacade;
  readonly reviews: ReviewsWorkQueueFacade;
  readonly promotions: Pick<
    PromotionsReportingFacade,
    'reviewsToDecide' | 'budgetsNearLimit' | 'referralsToReview'
  >;
  readonly marketing: Pick<MarketingReportFacade, 'referralsToReview'>;
  readonly wallet: WalletWorkQueueFacade;
  readonly customers: CustomersWorkQueueFacade;
  readonly systemRequests: SystemRequestsWorkQueueFacade;
}

/**
 * The work-queue sources of both panels, each bound to its owner's public facade (design
 * section 2), in the order the panel shows them within a level. Phase 1 adds them module by
 * module (ordering, catalog and sellers, security and certification, payments and
 * commission-payouts), then the seller tasks (PR 6; docs/modules/dashboard/notes.md).
 */
export function workQueueSources(owners: WorkQueueOwners): readonly WorkQueueSource[] {
  const { ordering, catalog, pricing, sellers, security, certification, payments } = owners;
  const { commissionPayouts, reviews, promotions, marketing } = owners;
  const { wallet, customers, systemRequests } = owners;
  return [
    {
      key: 'catalog.claims-without-certificate',
      panel: 'admin',
      level: 'critical',
      requires: [CATALOG_PRODUCT_VIEW.key],
      live: true,
      count: (context, query) => catalog.claimsWithoutCertificate(context, query),
    },
    {
      key: 'security.open-alerts',
      panel: 'admin',
      level: 'critical',
      requires: [SECURITY_VIEW.key],
      live: true,
      count: (context, query) => security.openAlerts(context, query),
    },
    {
      key: 'commission-payouts.disputes-due',
      panel: 'admin',
      level: 'critical',
      requires: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key],
      live: true,
      count: (context, query) => commissionPayouts.disputesDue(context, query),
    },
    {
      key: 'ordering.late-deliveries',
      panel: 'admin',
      level: 'critical',
      requires: [ORDERING_ORDER_VIEW.key],
      live: false,
      count: (context, query) => ordering.lateDeliveries(context, query),
    },
    {
      // Seller accept flow phase 5: paid orders no seller has answered yet (Shipments tab).
      key: 'ordering.awaiting-acceptance',
      panel: 'admin',
      level: 'critical',
      requires: [ORDERING_ORDER_VIEW.key],
      live: true,
      count: (context, query) => ordering.awaitingAcceptance(context, query),
    },
    {
      // No courier found, carrier state unknown: the Shipments Needs attention tab.
      key: 'ordering.delivery-problems',
      panel: 'admin',
      level: 'critical',
      requires: [ORDERING_ORDER_VIEW.key],
      live: true,
      count: (context, query) => ordering.deliveryProblems(context, query),
    },
    {
      key: 'ordering.failed-payments',
      panel: 'admin',
      level: 'today',
      requires: [ORDERING_ORDER_VIEW.key],
      live: false,
      staleAfterMinutes: FAILED_ITEM_STALE_AFTER_MINUTES,
      count: (context, query) => ordering.failedPayments(context, query),
    },
    {
      key: 'payments.failed-webhooks',
      panel: 'admin',
      level: 'today',
      // Its page is Stripe events, whose view Needs attention lists the same events.
      requires: [PAYMENTS_STRIPE_EVENT_VIEW.key],
      live: false,
      staleAfterMinutes: FAILED_WEBHOOK_STALE_MINUTES,
      count: (context, query) => payments.failedWebhooks(context, query),
    },
    {
      key: 'commission-payouts.failed-payouts',
      panel: 'admin',
      level: 'today',
      requires: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key],
      live: false,
      staleAfterMinutes: FAILED_ITEM_STALE_AFTER_MINUTES,
      count: (context, query) => commissionPayouts.failedPayouts(context, query),
    },
    {
      // Our books and Stripe, or two of our books, do not agree (page Money checks).
      key: 'commission-payouts.money-differences',
      panel: 'admin',
      level: 'today',
      requires: [COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key],
      live: false,
      staleAfterMinutes: FAILED_ITEM_STALE_AFTER_MINUTES,
      count: (context, query) => commissionPayouts.moneyDifferences(context, query),
    },
    {
      // These payouts are not sent until an admin approves them.
      key: 'commission-payouts.payouts-to-approve',
      panel: 'admin',
      level: 'today',
      requires: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key],
      live: false,
      count: (context, query) => commissionPayouts.payoutsToApprove(context, query),
    },
    {
      // Store credit an admin asked for, waiting for a second admin before it expires.
      key: 'wallet.credit-requests',
      panel: 'admin',
      level: 'today',
      requires: [WALLET_CREDIT_VIEW.key],
      live: false,
      count: (context, query) => wallet.creditRequests(context, query),
    },
    {
      key: 'ordering.pending-refunds',
      panel: 'admin',
      level: 'today',
      requires: [ORDERING_ORDER_VIEW.key],
      live: false,
      count: (context, query) => ordering.pendingRefunds(context, query),
    },
    {
      // Seller accept flow phase 5: ready pickups the buyer has not collected (Shipments tab).
      key: 'ordering.pickups-uncollected',
      panel: 'admin',
      level: 'today',
      requires: [ORDERING_ORDER_VIEW.key],
      live: false,
      count: (context, query) => ordering.pickupsUncollected(context, query),
    },
    {
      // Courier labels that cost more than the cap and wait for a decision: never overdue.
      key: 'ordering.cost-over-cap',
      panel: 'admin',
      level: 'today',
      requires: [ORDERING_ORDER_VIEW.key],
      live: false,
      count: (context, query) => ordering.costOverCap(context, query),
    },
    {
      key: 'sellers.applications',
      panel: 'admin',
      level: 'today',
      requires: [SELLERS_SELLER_VIEW.key],
      live: false,
      count: (context, query) => sellers.applications(context, query),
    },
    {
      key: 'catalog.pending-offers',
      panel: 'admin',
      level: 'today',
      requires: [CATALOG_PRODUCT_VIEW.key],
      live: false,
      count: (context, query) => catalog.pendingOffers(context, query),
    },
    {
      // Edits of live Offers held until an admin decides (Offer review, Edits tab).
      key: 'catalog.offer-changes',
      panel: 'admin',
      level: 'today',
      requires: [CATALOG_PRODUCT_VIEW.key],
      live: false,
      count: (context, query) => catalog.offerChanges(context, query),
    },
    {
      key: 'catalog.pending-revisions',
      panel: 'admin',
      level: 'today',
      requires: [CATALOG_PRODUCT_VIEW.key],
      live: false,
      count: (context, query) => catalog.pendingRevisions(context, query),
    },
    {
      key: 'pricing.price-holds',
      panel: 'admin',
      level: 'today',
      requires: [PRICING_PRICE_HOLD_VIEW.key],
      live: false,
      count: (context, query) => pricing.priceHolds(context, query),
    },
    {
      key: 'payments.restricted-accounts',
      panel: 'admin',
      level: 'today',
      requires: [PAYMENTS_CONNECTED_ACCOUNT_VIEW.key],
      live: false,
      count: (context, query) => payments.restrictedAccounts(context, query),
    },
    {
      key: 'commission-payouts.payout-holds',
      panel: 'admin',
      level: 'today',
      requires: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
      live: false,
      count: (context, query) => commissionPayouts.payoutHolds(context, query),
    },
    {
      key: 'reviews.disputed',
      panel: 'admin',
      level: 'today',
      requires: [REVIEWS_MODERATION_QUEUE.key],
      live: false,
      count: (context, query) => reviews.moderationDisputed(context, query),
    },
    {
      key: 'reviews.held',
      panel: 'admin',
      level: 'today',
      requires: [REVIEWS_MODERATION_QUEUE.key],
      live: false,
      count: (context, query) => reviews.moderationHeld(context, query),
    },
    {
      key: 'reviews.reported',
      panel: 'admin',
      level: 'today',
      requires: [REVIEWS_MODERATION_QUEUE.key],
      live: false,
      count: (context, query) => reviews.moderationReported(context, query),
    },
    {
      key: 'sellers.health-queue',
      panel: 'admin',
      level: 'today',
      requires: [SELLERS_SELLER_VIEW.key],
      live: false,
      count: (context, query) => sellers.unhealthySellers(context, query),
    },
    {
      // Tax section PR 1.2: approved sellers whose tax answer or number the register contradicts.
      key: 'sellers.tax-checks',
      panel: 'admin',
      level: 'today',
      requires: [SELLERS_TAX_REGISTRATION_VIEW.key],
      live: false,
      count: (context, query) => sellers.taxChecks(context, query),
    },
    {
      // Marketing plan PR 0.8: discounts at 80% of their budget or more. No deadline to pass.
      key: 'promotions.budgets-near-limit',
      panel: 'admin',
      level: 'today',
      requires: [PROMOTIONS_PROMOTION_MANAGE.key],
      live: false,
      count: (context, query) => promotions.budgetsNearLimit(context, query),
    },
    {
      // Business activities v2 phase 3: sellers asking to change their business activities.
      key: 'sellers.activity-requests',
      panel: 'admin',
      level: 'review',
      requires: [SELLERS_BUSINESS_ACTIVITY_MANAGE.key],
      live: false,
      count: (context, query) => sellers.activityChangeRequests(context, query),
    },
    {
      key: 'catalog.brand-merges',
      panel: 'admin',
      level: 'review',
      requires: [CATALOG_BRAND_READ.key],
      live: false,
      count: (context, query) => catalog.brandMerges(context, query),
    },
    {
      key: 'catalog.category-proposals',
      panel: 'admin',
      level: 'review',
      requires: [CATALOG_CATEGORY_PROPOSAL_DECIDE.key],
      live: false,
      count: (context, query) => catalog.categoryProposals(context, query),
    },
    {
      // Photo studio 3d: published products whose shop photos carry a quality warning.
      key: 'catalog.photos-need-attention',
      panel: 'admin',
      level: 'review',
      requires: [CATALOG_PRODUCT_VIEW.key],
      live: false,
      count: (context, query) => catalog.photosNeedAttention(context, query),
    },
    {
      // Offers that went live by themselves and get a check afterwards.
      key: 'catalog.offer-post-reviews',
      panel: 'admin',
      level: 'review',
      requires: [CATALOG_PRODUCT_VIEW.key],
      live: false,
      count: (context, query) => catalog.offerPostReviews(context, query),
    },
    {
      // Products whose food facts need a check by hand.
      key: 'catalog.diet-reviews',
      panel: 'admin',
      level: 'review',
      requires: [CATALOG_PRODUCT_VIEW.key],
      live: false,
      count: (context, query) => catalog.dietReviews(context, query),
    },
    {
      key: 'certification.seller-certificates',
      panel: 'admin',
      level: 'review',
      requires: [CERTIFICATION_SELLER_CERTIFICATE_VIEW.key],
      live: false,
      count: (context, query) => certification.sellerCertificates(context, query),
    },
    {
      key: 'certification.product-certificates',
      panel: 'admin',
      level: 'review',
      requires: [CERTIFICATION_PRODUCT_CERTIFICATE_VIEW.key],
      live: false,
      count: (context, query) => certification.productCertificates(context, query),
    },
    {
      // Marketing plan PR 0.8: seller discounts waiting for an admin's decision.
      key: 'promotions.reviews',
      panel: 'admin',
      level: 'review',
      requires: [PROMOTIONS_PROMOTION_MANAGE.key],
      live: false,
      count: (context, query) => promotions.reviewsToDecide(context, query),
    },
    {
      // Marketing plan PR 3.7: buyers whose invite waits for an admin.
      key: 'promotions.referrals',
      panel: 'admin',
      level: 'review',
      requires: [PROMOTIONS_REFERRAL_VIEW.key],
      live: false,
      count: (context, query) => promotions.referralsToReview(context, query),
    },
    {
      // Marketing plan PR 3.7: shops whose invite of a shop waits for an admin.
      key: 'marketing.seller-referrals',
      panel: 'admin',
      level: 'review',
      requires: [MARKETING_SELLER_REFERRAL_VIEW.key],
      live: false,
      count: (context, query) => marketing.referralsToReview(context, query),
    },
    {
      // Buyer accounts that will be deleted on their date unless the request is cancelled.
      key: 'customers.deletion-requests',
      panel: 'admin',
      level: 'review',
      requires: [ACCOUNT_DELETION_REQUESTS_VIEW.key],
      live: false,
      count: (context, query) => customers.deletionRequests(context, query),
    },
    {
      // Each admin's own number (what they may review, never their own requests): not cached.
      key: 'system-requests.to-review',
      panel: 'admin',
      level: 'review',
      requires: [SYSTEM_REQUESTS_REQUEST_VIEW.key],
      live: true,
      count: (context, query) => systemRequests.toReview(context, query),
    },
    // The seller tasks (PR 6): always the session's own seller.
    {
      key: 'ordering.late-orders',
      panel: 'seller',
      level: 'critical',
      requires: [ORDERING_SELLER_ORDER_VIEW.key],
      live: true,
      count: (context, query) => ordering.sellerLateOrders(context, query),
    },
    {
      // Seller accept flow: paid orders the seller has not accepted or rejected yet.
      key: 'ordering.awaiting-acceptance',
      panel: 'seller',
      level: 'critical',
      requires: [ORDERING_SELLER_ORDER_VIEW.key],
      live: true,
      count: (context, query) => ordering.sellerAwaitingAcceptance(context, query),
    },
    {
      key: 'commission-payouts.dispute-reply-needed',
      panel: 'seller',
      level: 'critical',
      requires: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key],
      live: true,
      count: (context, query) => commissionPayouts.sellerDisputesNeedingReply(context, query),
    },
    {
      key: 'payments.payouts-blocked',
      panel: 'seller',
      level: 'critical',
      requires: [PAYMENTS_PAYOUT_ACCOUNT_VIEW.key],
      live: false,
      count: (context, query) => payments.sellerPayoutsBlocked(context, query),
    },
    {
      key: 'ordering.to-ship-today',
      panel: 'seller',
      level: 'today',
      requires: [ORDERING_SELLER_ORDER_VIEW.key],
      live: false,
      count: (context, query) => ordering.sellerToShipToday(context, query),
    },
    {
      key: 'ordering.pickups-uncollected',
      panel: 'seller',
      level: 'today',
      requires: [ORDERING_SELLER_ORDER_VIEW.key],
      live: false,
      count: (context, query) => ordering.sellerPickupsUncollected(context, query),
    },
    {
      key: 'commission-payouts.payout-holds',
      panel: 'seller',
      level: 'today',
      requires: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key],
      live: false,
      count: (context, query) => commissionPayouts.sellerPayoutHolds(context, query),
    },
    {
      key: 'reviews.unanswered',
      panel: 'seller',
      level: 'review',
      requires: [REVIEWS_SELLER_VIEW.key],
      live: false,
      count: (context, query) => reviews.sellerUnanswered(context, query),
    },
  ];
}

/**
 * Dashboard (dashboards upgrade, option B; design section 6): a composition module with no tables
 * of its own. It reads only through other modules' public facades, with the caller's context
 * unchanged, and no module imports it (dependency-cruiser `nothing-imports-dashboard`).
 */
@Module({
  imports: [
    IdentityModule,
    OrderingModule,
    CatalogModule,
    PricingModule,
    SellersModule,
    SecurityModule,
    CertificationModule,
    PaymentsModule,
    CommissionPayoutsModule,
    ReviewsModule,
    PromotionsModule,
    MarketingModule,
    ReportingModule,
    SearchModule,
    WalletModule,
    CustomersModule,
    SystemRequestsModule,
    ListsModule,
  ],
  controllers: [
    AdminDashboardController,
    SellerMapController,
    SellerMapListController,
    SellerMapCoverageController,
    SellerDashboardController,
  ],
  providers: [
    registerLists('dashboard', DASHBOARD_LISTS),
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    {
      provide: VIEWER_PERMISSIONS,
      inject: [IDENTITY_FACADE],
      useFactory: (identity: IdentityFacade) => new IdentityViewerPermissions(identity),
    },
    {
      provide: WORK_QUEUE_SOURCES,
      inject: [
        ORDERING_WORK_QUEUE_FACADE,
        CATALOG_WORK_QUEUE_FACADE,
        PRICING_WORK_QUEUE_FACADE,
        SELLERS_WORK_QUEUE_FACADE,
        SECURITY_WORK_QUEUE_FACADE,
        CERTIFICATION_WORK_QUEUE_FACADE,
        PAYMENTS_WORK_QUEUE_FACADE,
        COMMISSION_PAYOUTS_WORK_QUEUE_FACADE,
        REVIEWS_WORK_QUEUE_FACADE,
        PROMOTIONS_REPORTING_FACADE,
        MARKETING_REPORT_FACADE,
        WALLET_WORK_QUEUE_FACADE,
        CUSTOMERS_WORK_QUEUE_FACADE,
        SYSTEM_REQUESTS_WORK_QUEUE_FACADE,
      ],
      useFactory: (
        ordering: OrderingWorkQueueFacade,
        catalog: CatalogWorkQueueFacade,
        pricing: PricingWorkQueueFacade,
        sellers: SellersWorkQueueFacade,
        security: SecurityWorkQueueFacade,
        certification: CertificationWorkQueueFacade,
        payments: PaymentsWorkQueueFacade,
        commissionPayouts: CommissionPayoutsWorkQueueFacade,
        reviews: ReviewsWorkQueueFacade,
        promotions: PromotionsReportingFacade,
        marketing: MarketingReportFacade,
        wallet: WalletWorkQueueFacade,
        customers: CustomersWorkQueueFacade,
        systemRequests: SystemRequestsWorkQueueFacade,
      ) => {
        const sources = workQueueSources({
          ordering,
          catalog,
          pricing,
          sellers,
          security,
          certification,
          payments,
          commissionPayouts,
          reviews,
          promotions,
          marketing,
          wallet,
          customers,
          systemRequests,
        });
        checkWorkQueueSources(sources);
        return sources;
      },
    },
    {
      provide: ViewAdminKpis,
      inject: [
        USE_CASE_GATE,
        VIEWER_PERMISSIONS,
        REPORTING_KPI_FACADE,
        SELLERS_FACADE,
        CATALOG_INDEX_FACADE,
        CATALOG_WORK_QUEUE_FACADE,
        SELLERS_WORK_QUEUE_FACADE,
        CERTIFICATION_WORK_QUEUE_FACADE,
        COMMISSION_PAYOUTS_WORK_QUEUE_FACADE,
        SEARCH_SUPPLY_FACADE,
        ORDERING_WORK_QUEUE_FACADE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        viewer: ViewerPermissions,
        reporting: ReportingKpiFacade,
        sellers: SellersFacade,
        catalog: CatalogIndexFacade,
        catalogQueues: CatalogWorkQueueFacade,
        sellerQueues: SellersWorkQueueFacade,
        certificationQueues: CertificationWorkQueueFacade,
        payoutQueues: CommissionPayoutsWorkQueueFacade,
        search: SearchSupplyFacade,
        ordering: OrderingWorkQueueFacade,
        clock: Clock,
      ) => {
        const deps: AdminKpisDependencies = {
          viewer,
          reporting,
          sellers,
          catalog,
          queues: {
            catalog: catalogQueues,
            sellers: sellerQueues,
            certification: certificationQueues,
            commissionPayouts: payoutQueues,
            search,
            ordering,
          },
          clock,
          timeoutMs: KPI_TIMEOUT_MS,
        };
        return new ViewAdminKpis(gate, deps);
      },
    },
    {
      provide: SELLER_MAP_SOURCE,
      inject: [MarketRegistry, MarketMapFiles, SERVICE_AREA_READER],
      useFactory: (markets: MarketRegistry, files: MarketMapFiles, areas: ServiceAreaReader) =>
        new MarketSellerMapSource(markets, files, areas),
    },
    {
      provide: STREET_MAP_SOURCE,
      inject: [CONNECTIONS],
      useFactory: (connections: Connections) => new ConnectionStreetMapSource(connections),
    },
    ...[
      ViewSellerMapTotals,
      OpenMapPostcode,
      ViewMapFilters,
      ViewStreetMap,
      ListMapSellers,
      ExportMapSellers,
      ViewSellerMapCoverage,
      ListMapPostcodes,
      ExportMapPostcodes,
    ].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        VIEWER_PERMISSIONS,
        SELLER_MAP_SOURCE,
        STREET_MAP_SOURCE,
        SELLERS_FACADE,
        REPORTING_KPI_FACADE,
        CATALOG_SELLER_OFFERS_FACADE,
        CLOCK,
        SHEET_WRITER,
      ],
      useFactory: (
        gate: UseCaseGate,
        viewer: ViewerPermissions,
        source: SellerMapSource,
        streetMap: StreetMapSource,
        sellers: SellersFacade,
        reporting: ReportingKpiFacade,
        catalog: CatalogSellerOffersFacade,
        clock: Clock,
        sheetWriter: SheetWriter,
      ) =>
        new type(gate, {
          viewer,
          source,
          streetMap,
          sellers,
          reporting,
          catalog,
          clock,
          sheetWriter,
          timeoutMs: SELLER_MAP_TIMEOUT_MS,
        }),
    })),
    {
      provide: ViewAdminNow,
      inject: [
        USE_CASE_GATE,
        VIEWER_PERMISSIONS,
        REPORTING_KPI_FACADE,
        ORDERING_WORK_QUEUE_FACADE,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        viewer: ViewerPermissions,
        reporting: ReportingKpiFacade,
        ordering: OrderingWorkQueueFacade,
        clock: Clock,
      ) => {
        const deps: AdminNowDependencies = {
          viewer,
          reporting,
          ordering,
          clock,
          timeoutMs: NOW_TIMEOUT_MS,
        };
        return new ViewAdminNow(gate, deps);
      },
    },
    {
      provide: ViewAdminAhead,
      inject: [
        USE_CASE_GATE,
        VIEWER_PERMISSIONS,
        COMMISSION_PAYOUTS_WORK_QUEUE_FACADE,
        MARKETING_REPORT_FACADE,
        PROMOTIONS_REPORTING_FACADE,
        CERTIFICATION_WORK_QUEUE_FACADE,
        CLOCK,
        MarketRegistry,
      ],
      useFactory: (
        gate: UseCaseGate,
        viewer: ViewerPermissions,
        payouts: CommissionPayoutsWorkQueueFacade,
        marketing: MarketingReportFacade,
        promotions: PromotionsReportingFacade,
        certification: CertificationWorkQueueFacade,
        clock: Clock,
        markets: MarketRegistry,
      ) =>
        new ViewAdminAhead(gate, {
          viewer,
          payouts,
          marketing,
          promotions,
          certification,
          clock,
          zoneOf: (market) => markets.get(market.marketId).timezone,
          timeoutMs: KPI_TIMEOUT_MS,
        }),
    },
    { provide: WorkQueueCache, useFactory: () => new WorkQueueCache() },
    ...[ViewAdminWorkQueue, ViewSellerTasks].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, VIEWER_PERMISSIONS, WORK_QUEUE_SOURCES, WorkQueueCache, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        viewer: ViewerPermissions,
        sources: readonly WorkQueueSource[],
        cache: WorkQueueCache,
        clock: Clock,
      ) => {
        const deps: DashboardDependencies = {
          viewer,
          sources,
          cache,
          clock,
          timeoutMs: WORK_QUEUE_TIMEOUT_MS,
        };
        return new type(gate, deps);
      },
    })),
  ],
})
export class DashboardModule {}
