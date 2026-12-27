'use client';

import { useSetNavBadge, type WorkQueueAnswer } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { callApi } from '../api/client.ts';
import {
  DIET_REVIEWS_BADGE_PATH,
  INBOX_BADGE_SOURCES,
  ISSUER_REQUESTS_PATH,
  ORDERS_NEEDS_ACTION_PATH,
  SHIPMENTS_COURIER_PATH,
  OFFER_EDITS_PATH,
  OFFER_FIRST_PATH,
  OFFER_REVIEWS_PATH,
  WORK_QUEUE_BADGE_PATH,
  inboxBadgesFromQueues,
  offerReviewsBadge,
  offerReviewsTotalBadge,
  ordersNeedsActionBadge,
  shipmentsBadge,
  workQueueBadge,
  withIssuerRequests,
  type InboxBadge,
} from './inbox-badges.ts';

/** The counts are read at most this often by the timer. */
const POLL_MS = 60_000;
/** A return to the tab refreshes the counts, but not more often than this. */
const FOCUS_GAP_MS = 10_000;

/**
 * Keeps the counters of the Inbox menu items fresh (seller requests, certification, catalogue
 * requests, pricing, offer reviews, diet reviews) and of Orders, Shipments and Accounting: when the shell loads, when the window gets focus and then
 * every 60 seconds while the tab is visible. Each read is made only when the session holds the
 * key of its queue, and a failed read clears that item's badge: the menu never shows an error.
 * System requests keep their own badge (system-requests/nav-badge.tsx).
 */
export function InboxNavBadges({
  workQueue,
  offerReviews,
  issuerRequests,
}: {
  /** The session may read the work queue (it holds the key of at least one Inbox queue). */
  readonly workQueue: boolean;
  /** The session may read the post-publication Offer review list. */
  readonly offerReviews: boolean;
  /** The session may read the issuer requests list (`certification.issuer.view`). */
  readonly issuerRequests: boolean;
}) {
  const t = useTranslations('inbox-badges');
  const setBadge = useSetNavBadge();
  const words = useRef(t);
  words.current = t;

  useEffect(() => {
    if (!workQueue && !offerReviews && !issuerRequests) {
      for (const source of INBOX_BADGE_SOURCES) setBadge(source, null);
      return undefined;
    }
    let live = true;
    let last = 0;
    const show = (source: string, badge: InboxBadge | null) => {
      setBadge(
        source,
        badge === null
          ? null
          : {
              count: badge.count,
              tone: badge.overdue > 0 ? 'critical' : 'info',
              label:
                source === 'work-queue'
                  ? words.current('queues', { count: badge.count })
                  : words.current(source === 'disputes' ? 'disputes' : 'label', {
                      waiting: badge.count,
                      overdue: badge.overdue,
                    }),
            },
      );
    };
    const refresh = async () => {
      last = Date.now();
      const none = Promise.resolve(null);
      const [queues, first, edits, after, issuers, orders, shipments, diet] = await Promise.all([
        workQueue ? callApi<WorkQueueAnswer>('GET', WORK_QUEUE_BADGE_PATH) : none,
        offerReviews
          ? callApi<{ totals?: Record<string, unknown> }>('GET', OFFER_FIRST_PATH)
          : none,
        offerReviews ? callApi<{ totalPending?: unknown }>('GET', OFFER_EDITS_PATH) : none,
        offerReviews ? callApi<{ totalOpen?: unknown }>('GET', OFFER_REVIEWS_PATH) : none,
        issuerRequests ? callApi<{ total?: unknown }>('GET', ISSUER_REQUESTS_PATH) : none,
        workQueue
          ? callApi<{ stages?: Record<string, unknown> | null }>('GET', ORDERS_NEEDS_ACTION_PATH)
          : none,
        workQueue
          ? callApi<{ counts?: { courier?: Record<string, unknown> | null } | null }>(
              'GET',
              SHIPMENTS_COURIER_PATH,
            )
          : none,
        // The Diet review queue needs the same key as the Offer review list.
        offerReviews ? callApi<{ totalOpen?: unknown }>('GET', DIET_REVIEWS_BADGE_PATH) : none,
      ]);
      if (!live) return;
      const found = workQueue && queues?.ok === true ? inboxBadgesFromQueues(queues.body) : {};
      if (workQueue) {
        for (const source of INBOX_BADGE_SOURCES) {
          if (
            source === 'inbox-offer-reviews' ||
            source === 'inbox-diet-reviews' ||
            source === 'inbox-certificates' ||
            source === 'orders' ||
            source === 'shipments' ||
            source === 'work-queue'
          ) {
            continue;
          }
          show(source, found[source] ?? null);
        }
      }
      if (workQueue) {
        show('work-queue', queues?.ok === true ? workQueueBadge(queues.body) : null);
        show('orders', orders?.ok === true ? ordersNeedsActionBadge(orders.body) : null);
        show('shipments', shipments?.ok === true ? shipmentsBadge(shipments.body) : null);
      }
      if (workQueue || issuerRequests) {
        // Certification: the seller certificates to review plus the open issuer requests.
        show(
          'inbox-certificates',
          withIssuerRequests(
            found['inbox-certificates'],
            issuers?.ok === true ? issuers.body : null,
          ),
        );
      }
      if (offerReviews) {
        show(
          'inbox-offer-reviews',
          offerReviewsTotalBadge({
            first: first?.ok === true ? first.body : null,
            edits: edits?.ok === true ? edits.body : null,
            after: after?.ok === true ? after.body : null,
          }),
        );
        show('inbox-diet-reviews', diet?.ok === true ? offerReviewsBadge(diet.body) : null);
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onFocus = () => {
      if (Date.now() - last >= FOCUS_GAP_MS) void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [workQueue, offerReviews, issuerRequests, setBadge]);

  return null;
}
