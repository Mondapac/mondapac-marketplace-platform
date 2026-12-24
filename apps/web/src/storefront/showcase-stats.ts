// How the buyer site reports that a showcase was shown or clicked (showcases phase 5): aggregate
// counts only, through the same-origin relay to `POST engagement/showcases`, which carries no
// cookie and keeps nothing about the buyer. A showcase is counted as shown once per page view,
// when at least half of it has been on screen; a click is any link inside it; a cart add is the add button of one of its cards, counted once per
// page view (the row led to a basket, not how many units). Events wait a moment
// so one request carries the page's showcases; a click or cart add is sent at once (the page may be leaving).
// Nothing is sent when the browser asks not to be tracked (Global Privacy Control).

import { onPopupPreview } from '../popup/preview-path.ts';

export const SHOWCASE_EVENTS_PATH = '/api/engagement/showcases';
/** The API's limits: 16 events naming at most 8 showcases per request. */
const MAX_EVENTS = 16;
const MAX_SHOWCASES = 8;
/** How long shown events wait for others of the same page before they are sent. */
export const FLUSH_DELAY_MS = 1500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ShowcaseEventType = 'impression' | 'click' | 'cart-add';

export interface ShowcaseEvent {
  readonly showcaseId: string;
  readonly type: ShowcaseEventType;
  /** On an impression: the row was drawn from the showcase's fallback source. */
  readonly fallback?: boolean;
}

/** The request bodies for the queued events: identical events once, within the API's limits. */
export function showcaseBatches(events: readonly ShowcaseEvent[]): ShowcaseEvent[][] {
  const unique: ShowcaseEvent[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (!UUID.test(event.showcaseId)) continue;
    const fallback = event.type === 'impression' && event.fallback === true;
    // One showcase is shown once per request, from its source or its fallback: the first wins.
    const key = `${event.showcaseId.toLowerCase()}|${event.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({
      showcaseId: event.showcaseId.toLowerCase(),
      type: event.type,
      ...(fallback ? { fallback: true } : {}),
    });
  }
  const batches: ShowcaseEvent[][] = [];
  let batch: ShowcaseEvent[] = [];
  let showcases = new Set<string>();
  for (const event of unique) {
    const grows = !showcases.has(event.showcaseId);
    if (batch.length >= MAX_EVENTS || (grows && showcases.size >= MAX_SHOWCASES)) {
      batches.push(batch);
      batch = [];
      showcases = new Set();
    }
    batch.push(event);
    showcases.add(event.showcaseId);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/**
 * Whether this page view must not be counted: the browser asks not to be tracked (Global Privacy
 * Control), or an admin is looking at a popup preview over a real page (popup upgrade PR 2.3).
 */
export function privacyControlOn(nav: { readonly globalPrivacyControl?: unknown } | undefined) {
  return nav?.globalPrivacyControl === true || onPopupPreview();
}

type Send = (path: string, init: RequestInit) => Promise<unknown>;

/**
 * One page view's queue. `report` adds an event; shown events are sent after
 * {@link FLUSH_DELAY_MS}, a click at once with everything waiting. `keepalive` lets a request
 * finish while the browser leaves the page. A failed send is dropped: counts are best effort.
 */
export function createShowcaseReporter(
  send: Send,
  options: {
    readonly privacyControl: boolean;
    readonly schedule?: (run: () => void, ms: number) => unknown;
  },
) {
  const schedule = options.schedule ?? ((run, ms) => setTimeout(run, ms));
  let queued: ShowcaseEvent[] = [];
  let timer = false;
  const flush = () => {
    timer = false;
    const events = queued;
    queued = [];
    for (const events_ of showcaseBatches(events)) {
      void send(SHOWCASE_EVENTS_PATH, {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: events_ }),
      }).catch(() => undefined);
    }
  };
  return {
    report(event: ShowcaseEvent) {
      if (options.privacyControl) return;
      queued.push(event);
      if (event.type !== 'impression') {
        flush();
        return;
      }
      if (!timer) {
        timer = true;
        schedule(flush, FLUSH_DELAY_MS);
      }
    },
    flush,
  };
}
