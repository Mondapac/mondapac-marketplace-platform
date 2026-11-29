// The counters of the admin Inbox menu items (BUG-022). Each Inbox queue shows how many items wait
// beside its menu entry. Most counts come from the dashboard's work queue (one read); the
// post-publication Offer review list gives its own `totalOpen`. System requests keep their own
// badge (system-requests/nav-badge.tsx).

import type { WorkQueueAnswer } from '@mondapac/ui';

/** The work queue's read, relayed by the panel server. */
export const WORK_QUEUE_BADGE_PATH = 'dashboard/admin/work-queue';
/** One row of the Offer review list is enough: the answer carries the open total. */
export const OFFER_REVIEWS_PATH = 'catalog/admin/offer-post-reviews?pageSize=1';

/** The keys that open a work-queue read for the Inbox: one per queue behind a badge. */
export const INBOX_QUEUE_KEYS = [
  'sellers.seller.view',
  'certification.seller-certificate.view',
  'catalog.product.view',
  'pricing.price-hold.view',
] as const;

/** The `badgeSource` of each Inbox menu item that has a counter (nav.ts). */
export const INBOX_BADGE_SOURCES = [
  'inbox-seller-requests',
  'inbox-certificates',
  'inbox-review-queue',
  'inbox-price-holds',
  'inbox-offer-reviews',
] as const;

/** The work-queue keys behind each badge; a badge adds up its keys. */
const QUEUES: Readonly<Record<string, readonly string[]>> = {
  'inbox-seller-requests': ['sellers.applications'],
  'inbox-certificates': ['certification.seller-certificates'],
  'inbox-review-queue': ['catalog.pending-revisions', 'catalog.pending-offers'],
  'inbox-price-holds': ['pricing.price-holds'],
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
