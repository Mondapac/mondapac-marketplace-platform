// How the buyer site reports that a module of a published page was shown or clicked (page editor
// phase 5): aggregate counts only, through the same-origin relay to `POST engagement/blocks`, which
// carries no cookie and keeps nothing about the buyer. A module is counted as shown once per page
// view, when at least half of it has been on screen; a click is any link inside it. Events wait a
// moment so one request carries the page's modules; a click is sent at once (the page may be
// leaving). Nothing is sent when the browser asks not to be tracked (Global Privacy Control).

export const BLOCK_EVENTS_PATH = '/api/engagement/blocks';
/** The API's limits: 20 events naming at most 2 pages per request. */
const MAX_EVENTS = 20;
const MAX_PAGES = 2;
/** How long shown events wait for others of the same page before they are sent. */
export const BLOCK_FLUSH_DELAY_MS = 1500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BlockEventType = 'impression' | 'click';

export interface BlockEvent {
  readonly pageId: string;
  readonly placementId: string;
  readonly type: BlockEventType;
}

/** The request bodies for the queued events: identical events once, within the API's limits. */
export function blockBatches(events: readonly BlockEvent[]): BlockEvent[][] {
  const unique: BlockEvent[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (!UUID.test(event.pageId) || !UUID.test(event.placementId)) continue;
    const pageId = event.pageId.toLowerCase();
    const placementId = event.placementId.toLowerCase();
    const key = `${pageId}|${placementId}|${event.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ pageId, placementId, type: event.type });
  }
  const batches: BlockEvent[][] = [];
  let batch: BlockEvent[] = [];
  let pages = new Set<string>();
  for (const event of unique) {
    const grows = !pages.has(event.pageId);
    if (batch.length >= MAX_EVENTS || (grows && pages.size >= MAX_PAGES)) {
      batches.push(batch);
      batch = [];
      pages = new Set();
    }
    batch.push(event);
    pages.add(event.pageId);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

type Send = (path: string, init: RequestInit) => Promise<unknown>;

/**
 * One page view's queue. `report` adds an event; shown events are sent after
 * {@link BLOCK_FLUSH_DELAY_MS}, a click at once with everything waiting. `keepalive` lets a request
 * finish while the browser leaves the page. A failed send is dropped: counts are best effort.
 */
export function createBlockReporter(
  send: Send,
  options: {
    readonly privacyControl: boolean;
    readonly schedule?: (run: () => void, ms: number) => unknown;
  },
) {
  const schedule = options.schedule ?? ((run, ms) => setTimeout(run, ms));
  let queued: BlockEvent[] = [];
  let timer = false;
  const flush = () => {
    timer = false;
    const events = queued;
    queued = [];
    for (const batch of blockBatches(events)) {
      void send(BLOCK_EVENTS_PATH, {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch }),
      }).catch(() => undefined);
    }
  };
  return {
    report(event: BlockEvent) {
      if (options.privacyControl) return;
      queued.push(event);
      if (event.type === 'click') {
        flush();
        return;
      }
      if (!timer) {
        timer = true;
        schedule(flush, BLOCK_FLUSH_DELAY_MS);
      }
    },
    flush,
  };
}
