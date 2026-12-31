'use client';

import { needsAction, useSetNavBadge, workQueueRows } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { callApi } from '../api/client.ts';
import { SELLER_TASKS_PATH, sellerQueue, type WorkQueueAnswer } from './queues.ts';

/** The `badgeSource` of the Today's tasks menu item. */
export const TASKS_BADGE_SOURCE = 'tasks';
const POLL_MS = 60_000;
const FOCUS_GAP_MS = 10_000;

/** How many tasks need the seller (a task with items, or one that could not be read). */
export function tasksBadgeCount(answer: WorkQueueAnswer): { count: number; overdue: boolean } {
  const rows = workQueueRows(answer, (key) =>
    sellerQueue(key) === null ? null : { label: key, href: null, signal: 'age' },
  );
  const open = rows.filter(needsAction);
  return {
    count: open.length,
    overdue: open.some((row) => row.state.kind === 'error' || row.state.overdue > 0),
  };
}

/**
 * Keeps the count beside the Today's tasks menu item fresh: when the shell loads, when the window
 * gets focus and every 60 seconds while the tab is visible. A failed read clears the badge: the
 * menu never shows an error. Does nothing, and never calls the API, when `enabled` is false.
 */
export function TasksNavBadge({
  enabled,
  background = false,
}: {
  readonly enabled: boolean;
  /** In a support visit (SEL-08): the read is not the person's own, so it keeps no visit open. */
  readonly background?: boolean;
}) {
  const t = useTranslations('tasks');
  const setBadge = useSetNavBadge();
  const words = useRef(t);
  words.current = t;

  useEffect(() => {
    if (!enabled) {
      setBadge(TASKS_BADGE_SOURCE, null);
      return undefined;
    }
    let live = true;
    let last = 0;
    const refresh = async () => {
      last = Date.now();
      const result = await callApi<WorkQueueAnswer>(
        'GET',
        SELLER_TASKS_PATH,
        undefined,
        undefined,
        undefined,
        background,
      );
      if (!live) return;
      if (!result.ok) {
        setBadge(TASKS_BADGE_SOURCE, null);
        return;
      }
      const { count, overdue } = tasksBadgeCount(result.body);
      setBadge(
        TASKS_BADGE_SOURCE,
        count > 0
          ? {
              count,
              tone: overdue ? 'critical' : 'info',
              label: words.current('badge', { count }),
            }
          : null,
      );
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
  }, [enabled, background, setBadge]);

  return null;
}
