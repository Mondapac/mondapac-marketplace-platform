'use client';

import { useSetNavBadge, type WorkQueueAnswer } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { callApi } from '../api/client.ts';
import {
  INBOX_BADGE_SOURCES,
  OFFER_REVIEWS_PATH,
  WORK_QUEUE_BADGE_PATH,
  inboxBadgesFromQueues,
  offerReviewsBadge,
  type InboxBadge,
} from './inbox-badges.ts';

/** The counts are read at most this often by the timer. */
const POLL_MS = 60_000;
/** A return to the tab refreshes the counts, but not more often than this. */
const FOCUS_GAP_MS = 10_000;

/**
 * Keeps the counters of the Inbox menu items fresh (seller requests, certification, catalogue
 * requests, pricing, offer reviews): when the shell loads, when the window gets focus and then
 * every 60 seconds while the tab is visible. Each read is made only when the session holds the
 * key of its queue, and a failed read clears that item's badge: the menu never shows an error.
 * System requests keep their own badge (system-requests/nav-badge.tsx).
 */
export function InboxNavBadges({
  workQueue,
  offerReviews,
}: {
  /** The session may read the work queue (it holds the key of at least one Inbox queue). */
  readonly workQueue: boolean;
  /** The session may read the post-publication Offer review list. */
  readonly offerReviews: boolean;
}) {
  const t = useTranslations('inbox-badges');
  const setBadge = useSetNavBadge();
  const words = useRef(t);
  words.current = t;

  useEffect(() => {
    if (!workQueue && !offerReviews) {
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
              label: words.current('label', { waiting: badge.count, overdue: badge.overdue }),
            },
      );
    };
    const refresh = async () => {
      last = Date.now();
      const [queues, reviews] = await Promise.all([
        workQueue ? callApi<WorkQueueAnswer>('GET', WORK_QUEUE_BADGE_PATH) : Promise.resolve(null),
        offerReviews
          ? callApi<{ totalOpen?: unknown }>('GET', OFFER_REVIEWS_PATH)
          : Promise.resolve(null),
      ]);
      if (!live) return;
      if (workQueue) {
        const found = queues?.ok === true ? inboxBadgesFromQueues(queues.body) : {};
        for (const source of INBOX_BADGE_SOURCES) {
          if (source === 'inbox-offer-reviews') continue;
          show(source, found[source] ?? null);
        }
      }
      if (offerReviews) {
        show('inbox-offer-reviews', reviews?.ok === true ? offerReviewsBadge(reviews.body) : null);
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
  }, [workQueue, offerReviews, setBadge]);

  return null;
}
