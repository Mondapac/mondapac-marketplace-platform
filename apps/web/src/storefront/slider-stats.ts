// How the buyer site reports that a slide of a slider was seen or clicked (slider PR 4.1):
// aggregate counts only, through the same-origin relay to `POST engagement/sliders`, which carries
// no cookie and keeps nothing about the buyer. A slide is counted as seen once per page view, when
// at least half of it has been on screen; a click is its link. The screen class (phone or desktop,
// by the width the site draws phone pictures at) goes with each request; it is not a device id.
// Seen events wait a moment so one request carries the page's slides; a click is sent at once
// (the page may be leaving). Nothing is sent when the browser asks not to be tracked (Global
// Privacy Control).

export const SLIDER_EVENTS_PATH = '/api/engagement/sliders';
/** The API's limits: 32 events naming at most 6 sliders per request. */
const MAX_EVENTS = 32;
const MAX_SLIDERS = 6;
/** How long seen events wait for others of the same page before they are sent. */
export const SLIDER_FLUSH_DELAY_MS = 1500;
/** The width below which the site draws phone pictures (home/promo-picture.tsx). */
export const PHONE_QUERY = '(max-width: 699.98px)';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SliderEventType = 'impression' | 'click';
export type SliderDevice = 'phone' | 'desktop';

export interface SliderEvent {
  readonly sliderId: string;
  readonly slideId: string;
  readonly type: SliderEventType;
}

/** The request events for the queued ones: identical events once, within the API's limits. */
export function sliderBatches(events: readonly SliderEvent[]): SliderEvent[][] {
  const unique: SliderEvent[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (!UUID.test(event.sliderId) || !UUID.test(event.slideId)) continue;
    const sliderId = event.sliderId.toLowerCase();
    const slideId = event.slideId.toLowerCase();
    const key = `${sliderId}|${slideId}|${event.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ sliderId, slideId, type: event.type });
  }
  const batches: SliderEvent[][] = [];
  let batch: SliderEvent[] = [];
  let sliders = new Set<string>();
  for (const event of unique) {
    const grows = !sliders.has(event.sliderId);
    if (batch.length >= MAX_EVENTS || (grows && sliders.size >= MAX_SLIDERS)) {
      batches.push(batch);
      batch = [];
      sliders = new Set();
    }
    batch.push(event);
    sliders.add(event.sliderId);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

type Send = (path: string, init: RequestInit) => Promise<unknown>;

/**
 * One page view's queue. `report` adds an event; seen events are sent after
 * {@link SLIDER_FLUSH_DELAY_MS}, a click at once with everything waiting. `keepalive` lets a
 * request finish while the browser leaves the page. A failed send is dropped: counts are best
 * effort. `device` is read when a request is sent.
 */
export function createSliderReporter(
  send: Send,
  options: {
    readonly privacyControl: boolean;
    readonly device: () => SliderDevice;
    readonly schedule?: (run: () => void, ms: number) => unknown;
  },
) {
  const schedule = options.schedule ?? ((run, ms) => setTimeout(run, ms));
  let queued: SliderEvent[] = [];
  let timer = false;
  const flush = () => {
    timer = false;
    const events = queued;
    queued = [];
    if (events.length === 0) return;
    const device = options.device();
    for (const part of sliderBatches(events)) {
      void send(SLIDER_EVENTS_PATH, {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device, events: part }),
      }).catch(() => undefined);
    }
  };
  return {
    report(event: SliderEvent) {
      if (options.privacyControl) return;
      queued.push(event);
      if (event.type === 'click') {
        flush();
        return;
      }
      if (!timer) {
        timer = true;
        schedule(flush, SLIDER_FLUSH_DELAY_MS);
      }
    },
    flush,
  };
}
