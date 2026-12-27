import { ok, Temporal } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { PLATFORM_TENANT_ID } from '../../platform/market-context/tenant';
import {
  CATALOG_BRAND_READ,
  CATALOG_CATEGORY_PROPOSAL_DECIDE,
  CATALOG_PRODUCT_VIEW,
} from '../catalog';
import {
  CERTIFICATION_PRODUCT_CERTIFICATE_VIEW,
  CERTIFICATION_SELLER_CERTIFICATE_VIEW,
} from '../certification';
import {
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../commission-payouts';
import { ACCOUNT_DELETION_REQUESTS_VIEW } from '../customers';
import { ORDERING_ORDER_VIEW, ORDERING_SELLER_ORDER_VIEW } from '../ordering';
import {
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_CUSTOMER_PAYMENT_VIEW,
  PAYMENTS_PAYOUT_ACCOUNT_VIEW,
} from '../payments';
import { PRICING_PRICE_HOLD_VIEW } from '../pricing';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../marketing';
import { PROMOTIONS_PROMOTION_MANAGE, PROMOTIONS_REFERRAL_VIEW } from '../promotions';
import { REVIEWS_MODERATION_QUEUE, REVIEWS_SELLER_VIEW } from '../reviews';
import { SECURITY_VIEW } from '../security';
import {
  SELLERS_BUSINESS_ACTIVITY_MANAGE,
  SELLERS_SELLER_VIEW,
  SELLERS_TAX_REGISTRATION_VIEW,
} from '../sellers';
import { SYSTEM_REQUESTS_REQUEST_VIEW } from '../system-requests';
import { WALLET_CREDIT_VIEW } from '../wallet';
import { checkWorkQueueSources } from './application/work-queue-source';
import { workQueueSources, type WorkQueueOwners } from './dashboard.module';

// The bound sources of the work queue (dashboards upgrade, phase 1): each queue's key, panel, level,
// keys and cache mode as the design gives them, and each one calls its owner's facade method with
// the caller's context and query unchanged.

const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const COUNT = { count: 1, overdue: 0, oldestAt: NOW };

describe('the bound work-queue sources', () => {
  const calls: { method: string; context: unknown; query: unknown }[] = [];
  const record = (method: string) => (context: unknown, query: unknown) => {
    calls.push({ method, context, query });
    return Promise.resolve(ok(COUNT));
  };
  const owners: WorkQueueOwners = {
    ordering: {
      lateDeliveries: record('ordering.lateDeliveries'),
      pendingRefunds: record('ordering.pendingRefunds'),
      failedPayments: record('ordering.failedPayments'),
      sellerLateOrders: record('ordering.sellerLateOrders'),
      sellerToShipToday: record('ordering.sellerToShipToday'),
      sellerAwaitingAcceptance: record('ordering.sellerAwaitingAcceptance'),
      sellerPickupsUncollected: record('ordering.sellerPickupsUncollected'),
      awaitingAcceptance: record('ordering.awaitingAcceptance'),
      pickupsUncollected: record('ordering.pickupsUncollected'),
      deliveryProblems: record('ordering.deliveryProblems'),
      costOverCap: record('ordering.costOverCap'),
      // The dashboard's "Orders in progress", not a queue.
      ordersInProgress: () => Promise.reject(new Error('not a queue')),
    },
    catalog: {
      claimsWithoutCertificate: record('catalog.claimsWithoutCertificate'),
      pendingOffers: record('catalog.pendingOffers'),
      pendingRevisions: record('catalog.pendingRevisions'),
      brandMerges: record('catalog.brandMerges'),
      categoryProposals: record('catalog.categoryProposals'),
      photosNeedAttention: record('catalog.photosNeedAttention'),
      offerChanges: record('catalog.offerChanges'),
      offerPostReviews: record('catalog.offerPostReviews'),
      dietReviews: record('catalog.dietReviews'),
      // The system alert's read, not a dashboard queue.
      offerReviewQueue: () => Promise.reject(new Error('not a queue')),
    },
    pricing: { priceHolds: record('pricing.priceHolds') },
    sellers: {
      applications: record('sellers.applications'),
      unhealthySellers: record('sellers.unhealthySellers'),
      activityChangeRequests: record('sellers.activityChangeRequests'),
      taxChecks: record('sellers.taxChecks'),
    },
    security: { openAlerts: record('security.openAlerts') },
    certification: {
      sellerCertificates: record('certification.sellerCertificates'),
      productCertificates: record('certification.productCertificates'),
      // A dashboard number of the KPI answer, not a work queue.
      expiringCertificates: () => Promise.reject(new Error('not a queue')),
      // The dashboard's "Next 7 days", not a work queue.
      certificatesEnding: () => Promise.reject(new Error('not a queue')),
    },
    payments: {
      failedWebhooks: record('payments.failedWebhooks'),
      restrictedAccounts: record('payments.restrictedAccounts'),
      sellerPayoutsBlocked: record('payments.sellerPayoutsBlocked'),
    },
    commissionPayouts: {
      failedPayouts: record('commissionPayouts.failedPayouts'),
      moneyDifferences: record('commissionPayouts.moneyDifferences'),
      payoutHolds: record('commissionPayouts.payoutHolds'),
      payoutsToApprove: record('commissionPayouts.payoutsToApprove'),
      disputesDue: record('commissionPayouts.disputesDue'),
      sellerDisputesNeedingReply: record('commissionPayouts.sellerDisputesNeedingReply'),
      sellerPayoutHolds: record('commissionPayouts.sellerPayoutHolds'),
      // A dashboard number of the KPI answer, not a work queue.
      disputesOpened: () => Promise.reject(new Error('not a queue')),
      // The dashboard's "Money to sellers", not a work queue.
      moneyToSellers: () => Promise.reject(new Error('not a queue')),
    },
    reviews: {
      sellerUnanswered: record('reviews.sellerUnanswered'),
      moderationDisputed: record('reviews.moderationDisputed'),
      moderationHeld: record('reviews.moderationHeld'),
      moderationReported: record('reviews.moderationReported'),
    },
    promotions: {
      reviewsToDecide: record('promotions.reviewsToDecide'),
      budgetsNearLimit: record('promotions.budgetsNearLimit'),
      referralsToReview: record('promotions.referralsToReview'),
    },
    marketing: { referralsToReview: record('marketing.referralsToReview') },
    wallet: { creditRequests: record('wallet.creditRequests') },
    customers: { deletionRequests: record('customers.deletionRequests') },
    systemRequests: { toReview: record('systemRequests.toReview') },
  };
  const sources = workQueueSources(owners);

  it('passes the boot check', () => {
    expect(() => checkWorkQueueSources(sources)).not.toThrow();
  });

  it('binds each queue as the design gives it', () => {
    expect(
      sources.map(({ key, panel, level, requires, live, staleAfterMinutes }) => ({
        key,
        panel,
        level,
        requires,
        live,
        staleAfterMinutes,
      })),
    ).toEqual([
      {
        key: 'catalog.claims-without-certificate',
        panel: 'admin',
        level: 'critical',
        requires: [CATALOG_PRODUCT_VIEW.key],
        live: true,
      },
      {
        key: 'security.open-alerts',
        panel: 'admin',
        level: 'critical',
        requires: [SECURITY_VIEW.key],
        live: true,
      },
      {
        key: 'commission-payouts.disputes-due',
        panel: 'admin',
        level: 'critical',
        requires: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key],
        live: true,
      },
      {
        key: 'ordering.late-deliveries',
        panel: 'admin',
        level: 'critical',
        requires: [ORDERING_ORDER_VIEW.key],
        live: false,
      },
      {
        key: 'ordering.awaiting-acceptance',
        panel: 'admin',
        level: 'critical',
        requires: [ORDERING_ORDER_VIEW.key],
        live: true,
      },
      {
        key: 'ordering.delivery-problems',
        panel: 'admin',
        level: 'critical',
        requires: [ORDERING_ORDER_VIEW.key],
        live: true,
      },
      {
        key: 'ordering.failed-payments',
        panel: 'admin',
        level: 'today',
        requires: [ORDERING_ORDER_VIEW.key],
        live: false,
        staleAfterMinutes: 60,
      },
      {
        key: 'payments.failed-webhooks',
        panel: 'admin',
        level: 'today',
        requires: [PAYMENTS_CUSTOMER_PAYMENT_VIEW.key],
        live: false,
        staleAfterMinutes: 60,
      },
      {
        key: 'commission-payouts.failed-payouts',
        panel: 'admin',
        level: 'today',
        requires: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key],
        live: false,
        staleAfterMinutes: 60,
      },
      {
        key: 'commission-payouts.money-differences',
        panel: 'admin',
        level: 'today',
        requires: [COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key],
        live: false,
        staleAfterMinutes: 60,
      },
      {
        key: 'commission-payouts.payouts-to-approve',
        panel: 'admin',
        level: 'today',
        requires: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key],
        live: false,
      },
      {
        key: 'wallet.credit-requests',
        panel: 'admin',
        level: 'today',
        requires: [WALLET_CREDIT_VIEW.key],
        live: false,
      },
      {
        key: 'ordering.pending-refunds',
        panel: 'admin',
        level: 'today',
        requires: [ORDERING_ORDER_VIEW.key],
        live: false,
      },
      {
        key: 'ordering.pickups-uncollected',
        panel: 'admin',
        level: 'today',
        requires: [ORDERING_ORDER_VIEW.key],
        live: false,
      },
      {
        key: 'ordering.cost-over-cap',
        panel: 'admin',
        level: 'today',
        requires: [ORDERING_ORDER_VIEW.key],
        live: false,
      },
      {
        key: 'sellers.applications',
        panel: 'admin',
        level: 'today',
        requires: [SELLERS_SELLER_VIEW.key],
        live: false,
      },
      {
        key: 'catalog.pending-offers',
        panel: 'admin',
        level: 'today',
        requires: [CATALOG_PRODUCT_VIEW.key],
        live: false,
      },
      {
        key: 'catalog.offer-changes',
        panel: 'admin',
        level: 'today',
        requires: [CATALOG_PRODUCT_VIEW.key],
        live: false,
      },
      {
        key: 'catalog.pending-revisions',
        panel: 'admin',
        level: 'today',
        requires: [CATALOG_PRODUCT_VIEW.key],
        live: false,
      },
      {
        key: 'pricing.price-holds',
        panel: 'admin',
        level: 'today',
        requires: [PRICING_PRICE_HOLD_VIEW.key],
        live: false,
      },
      {
        key: 'payments.restricted-accounts',
        panel: 'admin',
        level: 'today',
        requires: [PAYMENTS_CONNECTED_ACCOUNT_VIEW.key],
        live: false,
      },
      {
        key: 'commission-payouts.payout-holds',
        panel: 'admin',
        level: 'today',
        requires: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
        live: false,
      },
      {
        key: 'reviews.disputed',
        panel: 'admin',
        level: 'today',
        requires: [REVIEWS_MODERATION_QUEUE.key],
        live: false,
      },
      {
        key: 'reviews.held',
        panel: 'admin',
        level: 'today',
        requires: [REVIEWS_MODERATION_QUEUE.key],
        live: false,
      },
      {
        key: 'reviews.reported',
        panel: 'admin',
        level: 'today',
        requires: [REVIEWS_MODERATION_QUEUE.key],
        live: false,
      },
      {
        key: 'sellers.health-queue',
        panel: 'admin',
        level: 'today',
        requires: [SELLERS_SELLER_VIEW.key],
        live: false,
      },
      {
        key: 'sellers.tax-checks',
        panel: 'admin',
        level: 'today',
        requires: [SELLERS_TAX_REGISTRATION_VIEW.key],
        live: false,
      },
      {
        key: 'promotions.budgets-near-limit',
        panel: 'admin',
        level: 'today',
        requires: [PROMOTIONS_PROMOTION_MANAGE.key],
        live: false,
      },
      {
        key: 'sellers.activity-requests',
        panel: 'admin',
        level: 'review',
        requires: [SELLERS_BUSINESS_ACTIVITY_MANAGE.key],
        live: false,
      },
      {
        key: 'catalog.brand-merges',
        panel: 'admin',
        level: 'review',
        requires: [CATALOG_BRAND_READ.key],
        live: false,
      },
      {
        key: 'catalog.category-proposals',
        panel: 'admin',
        level: 'review',
        requires: [CATALOG_CATEGORY_PROPOSAL_DECIDE.key],
        live: false,
      },
      {
        key: 'catalog.photos-need-attention',
        panel: 'admin',
        level: 'review',
        requires: [CATALOG_PRODUCT_VIEW.key],
        live: false,
      },
      {
        key: 'catalog.offer-post-reviews',
        panel: 'admin',
        level: 'review',
        requires: [CATALOG_PRODUCT_VIEW.key],
        live: false,
      },
      {
        key: 'catalog.diet-reviews',
        panel: 'admin',
        level: 'review',
        requires: [CATALOG_PRODUCT_VIEW.key],
        live: false,
      },
      {
        key: 'certification.seller-certificates',
        panel: 'admin',
        level: 'review',
        requires: [CERTIFICATION_SELLER_CERTIFICATE_VIEW.key],
        live: false,
      },
      {
        key: 'certification.product-certificates',
        panel: 'admin',
        level: 'review',
        requires: [CERTIFICATION_PRODUCT_CERTIFICATE_VIEW.key],
        live: false,
      },
      {
        key: 'promotions.reviews',
        panel: 'admin',
        level: 'review',
        requires: [PROMOTIONS_PROMOTION_MANAGE.key],
        live: false,
      },
      {
        key: 'promotions.referrals',
        panel: 'admin',
        level: 'review',
        requires: [PROMOTIONS_REFERRAL_VIEW.key],
        live: false,
      },
      {
        key: 'marketing.seller-referrals',
        panel: 'admin',
        level: 'review',
        requires: [MARKETING_SELLER_REFERRAL_VIEW.key],
        live: false,
      },
      {
        key: 'customers.deletion-requests',
        panel: 'admin',
        level: 'review',
        requires: [ACCOUNT_DELETION_REQUESTS_VIEW.key],
        live: false,
      },
      {
        key: 'system-requests.to-review',
        panel: 'admin',
        level: 'review',
        requires: [SYSTEM_REQUESTS_REQUEST_VIEW.key],
        live: true,
      },
      {
        key: 'ordering.late-orders',
        panel: 'seller',
        level: 'critical',
        requires: [ORDERING_SELLER_ORDER_VIEW.key],
        live: true,
      },
      {
        key: 'ordering.awaiting-acceptance',
        panel: 'seller',
        level: 'critical',
        requires: [ORDERING_SELLER_ORDER_VIEW.key],
        live: true,
      },
      {
        key: 'commission-payouts.dispute-reply-needed',
        panel: 'seller',
        level: 'critical',
        requires: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key],
        live: true,
      },
      {
        key: 'payments.payouts-blocked',
        panel: 'seller',
        level: 'critical',
        requires: [PAYMENTS_PAYOUT_ACCOUNT_VIEW.key],
        live: false,
      },
      {
        key: 'ordering.to-ship-today',
        panel: 'seller',
        level: 'today',
        requires: [ORDERING_SELLER_ORDER_VIEW.key],
        live: false,
      },
      {
        key: 'ordering.pickups-uncollected',
        panel: 'seller',
        level: 'today',
        requires: [ORDERING_SELLER_ORDER_VIEW.key],
        live: false,
      },
      {
        key: 'commission-payouts.payout-holds',
        panel: 'seller',
        level: 'today',
        requires: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key],
        live: false,
      },
      {
        key: 'reviews.unanswered',
        panel: 'seller',
        level: 'review',
        requires: [REVIEWS_SELLER_VIEW.key],
        live: false,
      },
    ]);
  });

  it("calls each owner's facade with the caller's context and query unchanged", async () => {
    const market = testMarketContext('AU', PLATFORM_TENANT_ID);
    const context = testCallContext(market, 'system');
    const query = { now: NOW, staleBefore: NOW, signal: new AbortController().signal };
    for (const source of sources) expect(await source.count(context, query)).toEqual(ok(COUNT));
    expect(calls.map((c) => c.method)).toEqual([
      'catalog.claimsWithoutCertificate',
      'security.openAlerts',
      'commissionPayouts.disputesDue',
      'ordering.lateDeliveries',
      'ordering.awaitingAcceptance',
      'ordering.deliveryProblems',
      'ordering.failedPayments',
      'payments.failedWebhooks',
      'commissionPayouts.failedPayouts',
      'commissionPayouts.moneyDifferences',
      'commissionPayouts.payoutsToApprove',
      'wallet.creditRequests',
      'ordering.pendingRefunds',
      'ordering.pickupsUncollected',
      'ordering.costOverCap',
      'sellers.applications',
      'catalog.pendingOffers',
      'catalog.offerChanges',
      'catalog.pendingRevisions',
      'pricing.priceHolds',
      'payments.restrictedAccounts',
      'commissionPayouts.payoutHolds',
      'reviews.moderationDisputed',
      'reviews.moderationHeld',
      'reviews.moderationReported',
      'sellers.unhealthySellers',
      'sellers.taxChecks',
      'promotions.budgetsNearLimit',
      'sellers.activityChangeRequests',
      'catalog.brandMerges',
      'catalog.categoryProposals',
      'catalog.photosNeedAttention',
      'catalog.offerPostReviews',
      'catalog.dietReviews',
      'certification.sellerCertificates',
      'certification.productCertificates',
      'promotions.reviewsToDecide',
      'promotions.referralsToReview',
      'marketing.referralsToReview',
      'customers.deletionRequests',
      'systemRequests.toReview',
      'ordering.sellerLateOrders',
      'ordering.sellerAwaitingAcceptance',
      'commissionPayouts.sellerDisputesNeedingReply',
      'payments.sellerPayoutsBlocked',
      'ordering.sellerToShipToday',
      'ordering.sellerPickupsUncollected',
      'commissionPayouts.sellerPayoutHolds',
      'reviews.sellerUnanswered',
    ]);
    expect(calls.every((c) => c.context === context && c.query === query)).toBe(true);
  });
});
