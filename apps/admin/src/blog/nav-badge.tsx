'use client';

import { useSetNavBadge } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { callApi } from '../api/client.ts';
import { NEEDS_MY_REVIEW } from './list/posts-list-types.ts';
import { API_BLOG_POSTS } from './types.ts';

/** The `badgeSource` of the Blog menu item. */
export const BLOG_BADGE_SOURCE = 'blog';

/**
 * The read behind the badge: the posts list's own Needs my review count (one row asked, Previous
 * and next, so no total is counted twice).
 */
export const BLOG_BADGE_PATH = `${API_BLOG_POSTS}?view=${NEEDS_MY_REVIEW}&limit=1`;

/** The window event that asks the badge to read its count again (after a review decision). */
export const BLOG_BADGE_REFRESH = 'mondapac:blog-badge-refresh';

/** Read the badge's count again now: a decision on a post in review changes it at once. */
export function refreshBlogBadge(): void {
  window.dispatchEvent(new Event(BLOG_BADGE_REFRESH));
}

/** The count is read at most this often by the timer. */
const POLL_MS = 60_000;
/** A return to the tab refreshes the count, but not more often than this. */
const FOCUS_GAP_MS = 10_000;

/** The Needs my review count of a list answer; null when the answer has none. */
export function needsMyReviewOf(body: unknown): number | null {
  if (typeof body !== 'object' || body === null) return null;
  const counts = (body as { counts?: unknown }).counts;
  if (typeof counts !== 'object' || counts === null) return null;
  const value = (counts as Record<string, unknown>)[NEEDS_MY_REVIEW];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * The count beside Blog in the menu (blog upgrade PR 1.3): posts in review that someone else wrote
 * and sent, for an admin who may review. Read when the shell loads, when the window gets focus and
 * then every 60 seconds while the tab is visible. It never calls the API for an admin without the
 * review key, and a failed read clears the badge: the menu never shows an error. A review
 * decision in this tab asks for a read at once (`refreshBlogBadge`).
 */
export function BlogNavBadge({ enabled }: { readonly enabled: boolean }) {
  const t = useTranslations('blog.badge');
  const setBadge = useSetNavBadge();
  // The words may change with a render; reading them through a ref keeps the timer in place.
  const words = useRef(t);
  words.current = t;

  useEffect(() => {
    if (!enabled) {
      setBadge(BLOG_BADGE_SOURCE, null);
      return undefined;
    }
    let live = true;
    let last = 0;
    const refresh = async () => {
      last = Date.now();
      const result = await callApi<unknown>('GET', BLOG_BADGE_PATH);
      if (!live) return;
      const count = result.ok ? needsMyReviewOf(result.body) : null;
      setBadge(
        BLOG_BADGE_SOURCE,
        count === null || count === 0
          ? null
          : { count, tone: 'info', label: words.current('label', { count }) },
      );
    };
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onFocus = () => {
      if (Date.now() - last >= FOCUS_GAP_MS) void refresh();
    };
    const onDecision = () => void refresh();
    window.addEventListener('focus', onFocus);
    window.addEventListener(BLOG_BADGE_REFRESH, onDecision);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(BLOG_BADGE_REFRESH, onDecision);
    };
  }, [enabled, setBadge]);

  return null;
}
