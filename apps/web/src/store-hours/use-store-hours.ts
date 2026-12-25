'use client';

import { useEffect, useState } from 'react';
import {
  storeHoursAnswerOf,
  storeHoursIds,
  type StoreHours,
  type StoreHoursAnswer,
} from './store-hours.ts';

// Keeps the opening hours on a page true while it is open. A store can close or pause at any moment,
// and a page can come back from the browser's memory hours later, so an answer is asked for again at
// its next known change, at least every minute while the page is in view, and when the page comes
// back into view. An answer past its change that cannot be renewed is taken off the page.

const POLL_MS = 60_000;
/** Never asked more often than this, whatever the answer says. */
const LEAST_MS = 5_000;
const RETRY_MS = 30_000;
/** The longest an answer stays while it cannot be renewed. */
const KEEP_MS = 5 * 60_000;
const TIMEOUT_MS = 8_000;

type Read = StoreHoursAnswer | 'refused' | 'failed';

async function readStoreHours(key: string): Promise<Read> {
  try {
    const response = await fetch(`/api/store-hours?ids=${key}`, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 400 || response.status === 404) return 'refused';
    if (!response.ok) return 'failed';
    return storeHoursAnswerOf(await response.json()) ?? 'failed';
  } catch {
    return 'failed';
  }
}

/** How long after it was given an answer still holds: up to the first change of any of its stores. */
function holdsFor(answer: StoreHoursAnswer & { readonly enabled: true }): number {
  const from = Date.parse(answer.asOf);
  const changes = Object.values(answer.stores).flatMap(({ changesAt }) =>
    changesAt === null ? [] : [Date.parse(changesAt) - from],
  );
  return Math.max(0, Math.min(KEEP_MS, ...changes));
}

type Stores = Readonly<Record<string, StoreHours>>;
const NONE: Stores = {};

/**
 * The hours of these sellers by id; a store whose hours are not known, and every store while the
 * Market does not use store hours, is absent. `initial` is what the server read for the page:
 * `null` says there is nothing to show, and nothing is then asked.
 */
export function useStoreHours(
  sellerIds: readonly (string | undefined)[],
  initial?: StoreHoursAnswer | null,
): Stores {
  const key = storeHoursIds(sellerIds).join(',');
  const [stores, setStores] = useState<Stores>(initial?.enabled ? initial.stores : NONE);
  const quiet = key === '' || initial === null || initial?.enabled === false;

  useEffect(() => {
    if (quiet) {
      setStores(NONE);
      return;
    }
    let live = true;
    let asking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // What is on the page: since when it counts on this device's clock, and for how long.
    let held = initial?.enabled
      ? { since: Math.min(Date.parse(initial.asOf), Date.now()), holds: holdsFor(initial) }
      : null;
    const expired = () => held !== null && Date.now() - held.since >= held.holds;
    const drop = () => {
      held = null;
      setStores(NONE);
    };
    const plan = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible') void ask();
      }, ms);
    };
    const ask = async (): Promise<void> => {
      if (asking) return;
      asking = true;
      clearTimeout(timer);
      const since = Date.now();
      const read = await readStoreHours(key);
      asking = false;
      if (!live) return;
      if (read === 'failed') {
        if (expired()) drop();
        plan(RETRY_MS);
        return;
      }
      if (read === 'refused' || !read.enabled) {
        // Off, or nothing to ask: the page stays as it is without store hours.
        live = false;
        drop();
        return;
      }
      held = { since, holds: holdsFor(read) };
      setStores(read.stores);
      plan(Math.min(POLL_MS, Math.max(LEAST_MS, held.holds + 500)));
    };
    const back = () => {
      if (!live || document.visibilityState !== 'visible') return;
      if (expired()) drop();
      if (held === null || Date.now() - held.since >= LEAST_MS) void ask();
    };
    if (held === null || Date.now() - held.since >= LEAST_MS) back();
    else plan(Math.min(POLL_MS, Math.max(LEAST_MS, held.holds + 500)));
    document.addEventListener('visibilitychange', back);
    window.addEventListener('pageshow', back);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('pageshow', back);
    };
    // `initial` belongs to the key: a page for other stores brings its own.
  }, [key, quiet]);

  return stores;
}
