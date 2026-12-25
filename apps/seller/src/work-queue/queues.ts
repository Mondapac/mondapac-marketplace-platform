// The seller's tasks (dashboards upgrade phase 2, design section 3): what the panel knows of each
// queue `GET dashboard/seller/tasks` may answer. The API decides which queues a member sees (each
// needs its owner's key) and always counts the session's own store; the panel only gives each key
// its words, its page and how it signals. A key the panel does not know yet is left out.

import type { WorkQueueAnswer, WorkQueueSignal } from '@mondapac/ui';
import { EARNINGS_VIEW_PERMISSION } from '../earnings/types.ts';
import { ORDER_VIEW_PERMISSION } from '../orders/types.ts';
import { PAYOUT_VIEW_PERMISSION } from '../payout/types.ts';
import { REVIEWS_VIEW_PERMISSION } from '../reviews/types.ts';

export const SELLER_TASKS_PATH = 'dashboard/seller/tasks';

/** The full page of today's tasks. */
export const TASKS_PAGE = '/tasks';

export interface SellerQueue {
  readonly key: string;
  /** The key the API binds the queue to (dashboard.module.ts); the loader asks only with one. */
  readonly requires: string;
  readonly href: string;
  readonly signal: WorkQueueSignal;
  /**
   * Whether the row says how long its oldest item has waited ("Oldest 3h"). Off where that age is
   * not what the seller acts on: an order to ship today is paid at some time, and only its
   * ready-by time matters, which the API does not give yet (FE-123).
   */
  readonly showsAge: boolean;
}

/** In the API's order within a level (dashboard.module.ts `workQueueSources`, panel seller). */
export const SELLER_QUEUES: readonly SellerQueue[] = [
  // Critical.
  {
    key: 'ordering.late-orders',
    requires: ORDER_VIEW_PERMISSION,
    href: '/orders',
    signal: 'deadline',
    showsAge: true,
  },
  {
    // Paid orders waiting for the seller to accept or reject (seller accept flow).
    key: 'ordering.awaiting-acceptance',
    requires: ORDER_VIEW_PERMISSION,
    href: '/orders?tab=awaiting-acceptance',
    signal: 'age',
    showsAge: true,
  },
  {
    // The Disputed orders card: the reason, the seller's own deadline (never the bank's) and
    // "Contact us". There is no reply in the panel yet (phase 5), so the words ask for contact.
    key: 'commission-payouts.dispute-reply-needed',
    requires: EARNINGS_VIEW_PERMISSION,
    href: '/earnings#disputed-orders',
    signal: 'deadline',
    showsAge: true,
  },
  {
    // 0 or 1: the payout account is restricted, or its setup is not finished (both count).
    key: 'payments.payouts-blocked',
    requires: PAYOUT_VIEW_PERMISSION,
    href: '/accounting/payout-account',
    signal: 'fix',
    showsAge: true,
  },
  // Today.
  {
    // Accepted and not ready yet: the Preparing tab (the orders page reads `tab`, phase 3).
    key: 'ordering.to-ship-today',
    requires: ORDER_VIEW_PERMISSION,
    href: '/orders?tab=preparing',
    signal: 'age',
    showsAge: false,
  },
  {
    // Marked ready, not collected: the Ready tab.
    key: 'ordering.pickups-uncollected',
    requires: ORDER_VIEW_PERMISSION,
    href: '/orders?tab=ready',
    signal: 'age',
    showsAge: true,
  },
  {
    // Dispute holds are counted here too: a dispute shows in both queues.
    key: 'commission-payouts.payout-holds',
    requires: EARNINGS_VIEW_PERMISSION,
    href: '/earnings',
    signal: 'age',
    showsAge: true,
  },
  // Review.
  {
    // The Reviews page reads the tab from the address (reviews v2 phase 7, FE-124).
    key: 'reviews.unanswered',
    requires: REVIEWS_VIEW_PERMISSION,
    href: '/reviews?view=unanswered',
    signal: 'age',
    showsAge: true,
  },
];

const BY_KEY = new Map(SELLER_QUEUES.map((queue) => [queue.key, queue]));

export const sellerQueue = (key: string): SellerQueue | null => BY_KEY.get(key) ?? null;

/** Whether the session holds the key of at least one queue (else the read is not made at all). */
export function mayHaveTasks(permissionKeys: readonly string[]): boolean {
  const keys = new Set(permissionKeys);
  return SELLER_QUEUES.some((queue) => keys.has(queue.requires));
}

/** The message key of a queue's label: its API key with the dot as a nesting level. */
export const labelKey = (key: string): string => `queue.${key}`;

export type { WorkQueueAnswer };
