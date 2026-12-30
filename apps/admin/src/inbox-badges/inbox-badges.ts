// The counters of the admin Inbox menu items (BUG-022). Each Inbox queue shows how many items wait
// beside its menu entry. Most counts come from the dashboard's work queue (one read); the
// post-publication Offer review list gives its own `totalOpen`. System requests keep their own
// badge (system-requests/nav-badge.tsx).

import { needsAction, workQueueRows, type WorkQueueAnswer } from '@mondapac/ui';
import { adminQueue } from '../work-queue/queues.ts';

/** The work queue's read, relayed by the panel server. */
export const WORK_QUEUE_BADGE_PATH = 'dashboard/admin/work-queue';
/**
 * The Offer review page has three tabs, so its badge adds three reads. One row of each is enough:
 * the answer carries the total (BUG-053).
 */
export const OFFER_REVIEWS_PATH = 'catalog/admin/offer-post-reviews?pageSize=1';
export const OFFER_FIRST_PATH =
  'catalog/admin/review-queue?kind=offer-first-publication&pageSize=1';
/** The Diet review list asked for one row: its answer carries `totalOpen` (diet and allergen DA3). */
export const DIET_REVIEWS_BADGE_PATH = 'catalog/admin/diet-reviews?pageSize=1';
export const OFFER_EDITS_PATH = 'catalog/admin/offer-changes?paging=pages&pageSize=1';
/**
 * The Orders item's badge: the orders in the Needs action group (one row of the list is enough:
 * the answer carries the per-stage counts, phase 2 of the Orders page).
 */
export const ORDERS_NEEDS_ACTION_PATH =
  'ordering/admin/orders?stage=needs-action&page=1&pageSize=1';
/**
 * The Shipments list asked for one row: its answer carries the courier tab counts, and the badge
 * is Waiting for courier plus Problems (Fulfilment phase 5).
 */
export const SHIPMENTS_COURIER_PATH = 'ordering/admin/shipments?courier=all&page=1&pageSize=1';
/** The open "my issuer is not listed" requests: the Certification page's second queue. */
export const ISSUER_REQUESTS_PATH =
  'certification/admin/issuer-requests/list?paging=pages&pageSize=1';
export const ISSUER_REQUESTS_PERMISSION = 'certification.issuer.view';

/**
 * The keys that open a work-queue read for the badges: one per queue behind a badge (the Inbox
 * items, Shipments under Fulfilment, and the Accounting items).
 */
export const INBOX_QUEUE_KEYS = [
  'sellers.seller.view',
  'sellers.tax-registration.view',
  'certification.seller-certificate.view',
  'catalog.product.view',
  'pricing.price-hold.view',
  'ordering.order.view',
  'commission-payouts.settlement.view',
  'commission-payouts.payout.view',
  'commission-payouts.dispute.view',
  'wallet.credit.view',
  'commission-payouts.money-check.view',
  'payments.stripe-event.view',
] as const;

/** The `badgeSource` of each menu item that has a counter (nav.ts): Inbox, Sales and Accounting. */
export const INBOX_BADGE_SOURCES = [
  'work-queue',
  'inbox-seller-requests',
  'inbox-tax-checks',
  'inbox-certificates',
  'inbox-review-queue',
  'inbox-price-holds',
  'inbox-offer-reviews',
  'inbox-diet-reviews',
  'shipments',
  'orders',
  'payouts',
  'held-money',
  'disputes',
  'store-credit',
  'money-checks',
  'stripe-events',
] as const;

/** The work-queue keys behind each badge; a badge adds up its keys. */
const QUEUES: Readonly<Record<string, readonly string[]>> = {
  'inbox-seller-requests': ['sellers.applications'],
  'inbox-tax-checks': ['sellers.tax-checks'],
  'inbox-certificates': ['certification.seller-certificates'],
  'inbox-review-queue': ['catalog.pending-revisions', 'catalog.pending-offers'],
  'inbox-price-holds': ['pricing.price-holds'],
  // Accounting: each page's own work, from the same read.
  payouts: ['commission-payouts.payouts-to-approve'],
  'held-money': ['commission-payouts.payout-holds'],
  disputes: ['commission-payouts.disputes-due'],
  'store-credit': ['wallet.credit-requests'],
  'money-checks': ['commission-payouts.money-differences'],
  'stripe-events': ['payments.failed-webhooks'],
};

export interface InboxBadge {
  readonly count: number;
  readonly overdue: number;
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/**
 * The badge of each source the answer covers. A source whose queues are all missing or failed gets
 * no entry (no badge, never an error); a count of 0 gets none either. A failed queue beside a good
 * one is left out of the sum, so the badge never claims more than was counted.
 */
export function inboxBadgesFromQueues(answer: WorkQueueAnswer): Record<string, InboxBadge> {
  const queues: unknown = answer.queues;
  if (!Array.isArray(queues)) return {};
  const byKey = new Map<string, { count: number; overdue: number }>();
  for (const item of queues as readonly (Record<string, unknown> | null)[]) {
    if (typeof item?.['key'] !== 'string' || item['status'] !== 'ok') continue;
    const { count, overdue } = item;
    if (!isCount(count) || !isCount(overdue) || overdue > count) continue;
    byKey.set(item['key'], { count, overdue });
  }
  const result: Record<string, InboxBadge> = {};
  for (const [source, keys] of Object.entries(QUEUES)) {
    let count = 0;
    let overdue = 0;
    for (const key of keys) {
      const one = byKey.get(key);
      if (one === undefined) continue;
      count += one.count;
      overdue += one.overdue;
    }
    if (count > 0) result[source] = { count, overdue };
  }
  return result;
}

/** The Offer review badge from the list's answer (`totalOpen`); none for 0 or a bad body. */
export function offerReviewsBadge(body: { readonly totalOpen?: unknown }): InboxBadge | null {
  const open = body.totalOpen;
  return isCount(open) && open > 0 ? { count: open, overdue: 0 } : null;
}

/** The counts of the Offer review tabs: first publications, held edits and post-publication. */
export interface OfferReviewBodies {
  readonly first?: { readonly totals?: Record<string, unknown> } | null;
  readonly edits?: { readonly totalPending?: unknown } | null;
  readonly after?: { readonly totalOpen?: unknown } | null;
}

/**
 * The Offer review badge: every item the page's three tabs wait on. A tab whose read failed or is
 * malformed adds nothing, so the badge never claims more than was counted; none for a sum of 0.
 */
export function offerReviewsTotalBadge(bodies: OfferReviewBodies): InboxBadge | null {
  const parts = [
    bodies.first?.totals?.['offer-first-publication'],
    bodies.edits?.totalPending,
    bodies.after?.totalOpen,
  ];
  const count = parts.reduce<number>((sum, part) => sum + (isCount(part) ? part : 0), 0);
  return count > 0 ? { count, overdue: 0 } : null;
}

/** Adds the open issuer requests (`total`, in pages mode) to the Certification badge. */
export function withIssuerRequests(
  badge: InboxBadge | undefined,
  body: { readonly total?: unknown } | null | undefined,
): InboxBadge | null {
  const total = body?.total;
  const count = (badge?.count ?? 0) + (isCount(total) ? total : 0);
  return count > 0 ? { count, overdue: badge?.overdue ?? 0 } : null;
}

/** The Orders badge from the list's answer (`stages['needs-action']`); none for 0 or a bad body. */
export function ordersNeedsActionBadge(body: {
  readonly stages?: Record<string, unknown> | null;
}): InboxBadge | null {
  const count = body.stages?.['needs-action'];
  return isCount(count) && count > 0 ? { count, overdue: 0 } : null;
}

/** The Shipments badge from the list's answer: Waiting for courier plus Problems; none for 0 or a bad body. */
export function shipmentsBadge(body: {
  readonly counts?: { readonly courier?: Record<string, unknown> | null } | null;
}): InboxBadge | null {
  const courier = body.counts?.courier;
  const waiting = courier?.['waiting'];
  const problems = courier?.['problems'];
  if (!isCount(waiting) || !isCount(problems)) return null;
  const count = waiting + problems;
  // A part with no courier found or a failed delivery is an incident: every one is overdue.
  return count > 0 ? { count, overdue: problems } : null;
}

/**
 * The Work queue item's badge: how many queues need action (a queue with items, or one that could
 * not be read), the same rows the dashboard card counts. Overdue marks it critical when any queue
 * holds an overdue item. None when every queue is clear.
 */
export function workQueueBadge(answer: WorkQueueAnswer): InboxBadge | null {
  const rows = workQueueRows(answer, (key) =>
    adminQueue(key) === null ? null : { label: key, href: null, signal: 'age' },
  );
  const open = rows.filter(needsAction);
  if (open.length === 0) return null;
  const overdue = open.some((row) => row.state.kind === 'error' || row.state.overdue > 0);
  return { count: open.length, overdue: overdue ? 1 : 0 };
}
