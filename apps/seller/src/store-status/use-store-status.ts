'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { callApi } from '../api/client.ts';
import { STORE_STATUS_PATH } from '../store-hours/closing/types.ts';
import { storeStatusNowOf, type StoreStatusNow } from './types.ts';

/** ADR-0064 decision 8: an answer is kept until its next planned change or for a minute. */
const POLL_MS = 60_000;
const FOCUS_GAP_MS = 10_000;
/** Without a new answer for this long the last one is not shown any more. */
const STALE_MS = 3 * POLL_MS;
/** After a planned change the API is asked a moment later, so that the change has passed there. */
const AFTER_CHANGE_MS = 1_000;

interface Shared {
  /** Whose status it is. */
  readonly sellerId: string;
  /** Null: not read yet, or not known any more. */
  readonly view: StoreStatusNow | null;
  /** The last read failed and nothing known is left to show. */
  readonly failed: boolean;
}

// One answer for the whole tab: every page of the panel draws its own shell, so without it the
// control would start empty at each page. In the browser only; the server always renders without it.
let shared: Shared = { sellerId: '', view: null, failed: false };
let readAt = 0;
/** Rises with every change, so that a read that began before it cannot bring the old answer back. */
let round = 0;
const listeners = new Set<() => void>();

function publish(next: Shared): void {
  shared = next;
  for (const listener of listeners) listener();
}

/** Shows the answer of a change at once. */
export function showStoreStatus(view: StoreStatusNow): void {
  round += 1;
  readAt = Date.now();
  publish({ ...shared, view, failed: false });
}

/** In a support visit (SEL-08): these reads are the frame's own, so they keep no visit open. */
let inBackground = false;

/** Reads the status again, for example after another part of the page changed it. */
export async function refreshStoreStatus(): Promise<void> {
  const { sellerId } = shared;
  if (sellerId === '') return;
  round += 1;
  const mine = round;
  const answer = await callApi<unknown>(
    'GET',
    STORE_STATUS_PATH,
    undefined,
    undefined,
    undefined,
    inBackground,
  );
  if (mine !== round || shared.sellerId !== sellerId) return;
  const view = answer.ok ? storeStatusNowOf(answer.body) : null;
  if (view !== null) {
    readAt = Date.now();
    publish({ sellerId, view, failed: false });
    return;
  }
  // The last answer stands while it can still be right; then nothing is guessed.
  const last = shared.view;
  const passed = last?.changesAt != null && Date.parse(last.changesAt) <= Date.now();
  if (last === null || passed || Date.now() - readAt >= STALE_MS) {
    publish({ sellerId, view: null, failed: true });
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const NOTHING: Shared = { sellerId: '', view: null, failed: false };

/** The status as last read by the control of this page, without reading it. */
export const useSharedStoreStatus = (): StoreStatusNow | null =>
  useSyncExternalStore(
    subscribe,
    () => shared,
    () => NOTHING,
  ).view;

/**
 * Keeps the store's status fresh: at once, when it changes by itself, every minute while the tab is
 * visible and when the window gets the focus.
 */
export function useStoreStatus(sellerId: string, background = false): Omit<Shared, 'sellerId'> {
  const now = useSyncExternalStore(
    subscribe,
    () => shared,
    () => NOTHING,
  );
  const mine = now.sellerId === sellerId;
  const off = mine && now.view?.enabled === false;

  useEffect(() => {
    inBackground = background;
    if (shared.sellerId !== sellerId) {
      round += 1;
      readAt = 0;
      publish({ sellerId, view: null, failed: false });
    }
    void refreshStoreStatus();
  }, [sellerId, background]);

  const readIfSeen = useCallback(() => {
    if (document.visibilityState === 'visible') void refreshStoreStatus();
  }, []);
  useEffect(() => {
    // Switched off for the Market: the next full load asks again.
    if (off) return undefined;
    const timer = setInterval(readIfSeen, POLL_MS);
    const onFocus = () => {
      if (Date.now() - readAt >= FOCUS_GAP_MS) void refreshStoreStatus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [off, readIfSeen]);

  const changesAt = mine && !off ? (now.view?.changesAt ?? null) : null;
  useEffect(() => {
    if (changesAt === null) return undefined;
    const left = Date.parse(changesAt) - Date.now();
    // Further away than a minute the interval gets there first, and starts this again. Passed
    // already: this device's clock runs ahead of the server's, and asking at once would never end.
    if (left <= 0 || left > POLL_MS) return undefined;
    const timer = setTimeout(readIfSeen, left + AFTER_CHANGE_MS);
    return () => clearTimeout(timer);
    // `now.view`: each new answer counts the time left again.
  }, [changesAt, now.view, readIfSeen]);

  return mine ? now : NOTHING;
}

/** For tests: every spec starts without an answer. */
export function forgetStoreStatus(): void {
  round += 1;
  readAt = 0;
  shared = NOTHING;
}
