// The admin's work queue (dashboards upgrade phase 2, design section 2): what the panel knows of
// each queue `GET dashboard/admin/work-queue` may answer. The API decides which queues an admin
// sees (each needs its owner's key); the panel only gives each key its words, its list and how it
// signals. A key the panel does not know yet is left out (packages/ui `workQueueRows`).

import type { WorkQueueAnswer, WorkQueueSignal } from '@mondapac/ui';
import { ordersHref } from '../orders/orders-link.ts';

export const WORK_QUEUE_PATH = 'dashboard/admin/work-queue';

/** The full page of every queue. */
export const WORK_QUEUE_PAGE = '/work-queue';

/**
 * A queue's own row on the full page (`?view=all&queue=<key>`): where the dashboard card sends a
 * queue with no list yet (FE-121), so the row is never a dead end. The page tints that row.
 */
export const queueRowHref = (key: string): string =>
  `${WORK_QUEUE_PAGE}?view=all&queue=${encodeURIComponent(key)}`;

export interface AdminQueue {
  readonly key: string;
  /** The keys the API binds the queue to (dashboard.module.ts); the loader asks only with one. */
  readonly requires: string;
  /**
   * The queue's list. Null while the panel has no list for exactly these items (they are recorded
   * in the future-enhancements register): the row then shows without a link.
   */
  readonly href: string | null;
  readonly signal: WorkQueueSignal;
  /** A deadline further ahead than this is normal, so the row stays neutral (packages/ui). */
  readonly calmBeyondMinutes?: number;
}

/** The two queues whose date is normally days away ask for attention in its last two days. */
const NEAR_DATE_MINUTES = 48 * 60;

/** In the API's order within a level (dashboard.module.ts `workQueueSources`). */
export const ADMIN_QUEUES: readonly AdminQueue[] = [
  // Critical.
  {
    key: 'catalog.claims-without-certificate',
    requires: 'catalog.product.view',
    href: null,
    signal: 'incident',
  },
  {
    key: 'security.open-alerts',
    requires: 'security.centre.view',
    href: '/security/alerts',
    signal: 'age',
  },
  {
    key: 'commission-payouts.disputes-due',
    requires: 'commission-payouts.dispute.view',
    // The deadline filter counts the same cases: due within 24 hours or past due.
    href: '/disputes?view=needs-response&due=next-24-hours',
    signal: 'deadline',
  },
  {
    key: 'ordering.late-deliveries',
    requires: 'ordering.order.view',
    href: '/shipments',
    signal: 'deadline',
  },
  {
    key: 'ordering.awaiting-acceptance',
    requires: 'ordering.order.view',
    href: '/orders?tab=awaiting-acceptance',
    signal: 'deadline',
  },
  {
    key: 'ordering.delivery-problems',
    requires: 'ordering.order.view',
    href: '/orders?tab=courier-problems',
    signal: 'incident',
  },
  // Today.
  {
    key: 'ordering.failed-payments',
    requires: 'ordering.order.view',
    // Cancelled orders (drill-down): the list has no cancel-reason or cancelled-day filter yet,
    // so it shows every cancelled order, the failed payments among them.
    href: ordersHref({ status: 'cancelled' }),
    signal: 'age',
  },
  {
    key: 'payments.failed-webhooks',
    requires: 'payments.stripe-event.view',
    href: '/stripe-events',
    signal: 'age',
  },
  {
    key: 'commission-payouts.failed-payouts',
    requires: 'commission-payouts.payout.view',
    href: '/payouts?status=failed',
    signal: 'age',
  },
  {
    // What the nightly money checks found and nobody has closed yet.
    key: 'commission-payouts.money-differences',
    requires: 'commission-payouts.money-check.view',
    href: '/money-checks',
    signal: 'age',
  },
  {
    // These payouts are not sent until an admin approves them.
    key: 'commission-payouts.payouts-to-approve',
    requires: 'commission-payouts.payout.view',
    href: '/payouts?status=awaiting-approval',
    signal: 'age',
  },
  {
    // Store credit an admin asked for, waiting for a second admin before it expires.
    key: 'wallet.credit-requests',
    requires: 'wallet.credit.view',
    href: '/store-credit',
    signal: 'age',
  },
  {
    key: 'ordering.pending-refunds',
    requires: 'ordering.order.view',
    href: '/refunds',
    signal: 'age',
  },
  {
    key: 'ordering.pickups-uncollected',
    requires: 'ordering.order.view',
    href: '/orders?tab=pickup-waiting',
    signal: 'age',
  },
  {
    // Courier labels that cost more than the cap and wait for a decision: never overdue.
    key: 'ordering.cost-over-cap',
    requires: 'ordering.order.view',
    href: '/orders?tab=cost-over-cap',
    signal: 'age',
  },
  {
    key: 'sellers.applications',
    requires: 'sellers.seller.view',
    href: '/sellers?tab=awaiting-review',
    signal: 'age',
  },
  {
    key: 'catalog.pending-offers',
    requires: 'catalog.product.view',
    href: '/review?type=offer',
    signal: 'age',
  },
  {
    // Edits of live Offers held until an admin decides (Offer review, Edits tab).
    key: 'catalog.offer-changes',
    requires: 'catalog.product.view',
    href: '/offer-reviews?tab=edits',
    signal: 'age',
  },
  {
    key: 'catalog.pending-revisions',
    requires: 'catalog.product.view',
    href: '/review',
    signal: 'age',
  },
  {
    key: 'pricing.price-holds',
    requires: 'pricing.price-hold.view',
    href: '/price-holds',
    signal: 'age',
  },
  {
    key: 'payments.restricted-accounts',
    requires: 'payments.connected-account.view',
    href: '/payout-accounts?status=restricted',
    signal: 'age',
  },
  {
    key: 'commission-payouts.payout-holds',
    requires: 'commission-payouts.settlement.view',
    href: '/held-money?view=held',
    signal: 'age',
  },
  {
    key: 'reviews.disputed',
    requires: 'reviews.moderation.queue',
    href: '/reviews/moderation?view=held&reportReason=illness-disputed',
    signal: 'deadline',
  },
  {
    key: 'reviews.held',
    requires: 'reviews.moderation.queue',
    href: '/reviews/moderation?view=held',
    signal: 'age',
  },
  {
    key: 'reviews.reported',
    requires: 'reviews.moderation.queue',
    href: '/reviews/moderation?view=reported',
    signal: 'age',
  },
  {
    key: 'sellers.health-queue',
    requires: 'sellers.seller.view',
    href: '/sellers/needs-a-look',
    signal: 'age',
  },
  {
    // Tax section PR 1.2: the business register gives another answer than the seller.
    key: 'sellers.tax-checks',
    requires: 'sellers.tax-registration.view',
    href: '/sellers?taxCheck=open',
    signal: 'age',
  },
  {
    // Marketing plan PR 0.9: the list's own budget filter. The first-order discount is a Market
    // setting, so it counts here and is not in the list (FE-20261224-budget-queue-first-order).
    key: 'promotions.budgets-near-limit',
    requires: 'promotions.promotion.manage',
    href: '/promotions?budget=warning',
    signal: 'age',
  },
  // Review.
  {
    // Business activities v2 phase 3: sellers asking to change their business activities.
    key: 'sellers.activity-requests',
    requires: 'sellers.business-activity.manage',
    href: '/catalog/business-activities/requests',
    signal: 'age',
  },
  {
    key: 'catalog.brand-merges',
    requires: 'catalog.brand.read',
    // Brands v2 phase 3: straight to the Duplicates page (FE-120 for brands).
    href: '/catalog/brands/duplicates',
    signal: 'age',
  },
  {
    key: 'catalog.category-proposals',
    requires: 'catalog.category-proposal.decide',
    href: '/catalog/categories?tab=proposals',
    signal: 'age',
  },
  {
    // Photo studio 3d: the Products list's photo filter counts the same products.
    key: 'catalog.photos-need-attention',
    requires: 'catalog.product.view',
    href: '/catalog/products?photo=needs-attention',
    signal: 'age',
  },
  {
    // Offers that went live by themselves and get a check afterwards.
    key: 'catalog.offer-post-reviews',
    requires: 'catalog.product.view',
    href: '/offer-reviews?tab=after',
    signal: 'age',
  },
  {
    // Products whose food facts need a check by hand.
    key: 'catalog.diet-reviews',
    requires: 'catalog.product.view',
    href: '/diet-reviews',
    signal: 'age',
  },
  {
    key: 'certification.seller-certificates',
    requires: 'certification.seller-certificate.view',
    href: '/certificates',
    signal: 'age',
  },
  {
    key: 'certification.product-certificates',
    requires: 'certification.product-certificate.view',
    href: null,
    signal: 'age',
  },
  {
    // Marketing plan PR 0.9: what sellers' promotions wait for in the review queue.
    key: 'promotions.reviews',
    requires: 'promotions.promotion.manage',
    href: '/review?type=promotion',
    signal: 'age',
  },
  {
    // Marketing plan PR 3.7: the referrals held for a person, on the Needs review tab of each page.
    key: 'promotions.referrals',
    requires: 'promotions.referral.view',
    href: '/buyer-referral?tab=review',
    signal: 'age',
  },
  {
    key: 'marketing.seller-referrals',
    requires: 'marketing.seller-referral.view',
    href: '/seller-referral?tab=review',
    signal: 'age',
  },
  {
    // Buyer accounts that will be deleted on their date unless the request is cancelled.
    key: 'customers.deletion-requests',
    requires: 'customers.account-deletion-requests.view',
    href: '/customers/deletion-requests',
    signal: 'deadline',
    calmBeyondMinutes: NEAR_DATE_MINUTES,
  },
  {
    // Each admin's own number (what they may review, never their own requests): not cached.
    key: 'system-requests.to-review',
    requires: 'system-requests.request.view',
    href: '/system-requests?view=needs-my-review',
    signal: 'deadline',
    calmBeyondMinutes: NEAR_DATE_MINUTES,
  },
];

const BY_KEY = new Map(ADMIN_QUEUES.map((queue) => [queue.key, queue]));

export const adminQueue = (key: string): AdminQueue | null => BY_KEY.get(key) ?? null;

/** Whether the session holds the key of at least one queue (else the read is not made at all). */
export function mayHaveWorkQueue(permissionKeys: readonly string[]): boolean {
  const keys = new Set(permissionKeys);
  return ADMIN_QUEUES.some((queue) => keys.has(queue.requires));
}

/** The message key of a queue's label: its API key with the dot as a nesting level. */
export const labelKey = (key: string): string => `queue.${key}`;

export type { WorkQueueAnswer };
