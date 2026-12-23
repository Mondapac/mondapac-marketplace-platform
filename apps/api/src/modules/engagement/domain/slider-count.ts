import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { dayOf, idOf, type BlockFieldProblem } from './block-count';

// Slider counts (slider design v5 section 9, PR 4.1). How often each slide of a slider (CMS >
// Sliders) was seen and clicked, as two numbers per (Market, slider, slide, device, UTC day),
// wherever the slider is placed. Aggregate only, like the showcase counts: an event is never
// stored, and nothing identifies who sent it (no account, guest token, cookie, IP address or user
// agent is read or kept). `device` is the width class of the screen (phone or desktop), the same
// two the slide's "Show on" setting knows; it is not a device id. The numbers are for the admin
// only; they never feed a ranking, an order of slides or a payout.

export const SLIDER_EVENT_TYPES = ['impression', 'click'] as const;
export type SliderEventType = (typeof SLIDER_EVENT_TYPES)[number];

/** The width class of the buyer's screen when the slide was seen. */
export const SLIDER_DEVICES = ['phone', 'desktop'] as const;
export type SliderDevice = (typeof SLIDER_DEVICES)[number];

/**
 * The most events one request may carry. A page holds at most 6 sliders and a slider shows at most
 * 8 slides at one moment, plus its fallback; a request carries a few of them, each seen and clicked.
 */
export const MAX_SLIDER_EVENTS = 32;

/**
 * The most distinct sliders one request may name: a page holds at most 6 (storefront's
 * MAX_SLIDERS_PER_PAGE), and storefront is asked once per request for all of them.
 */
export const MAX_SLIDERS_PER_REQUEST = 6;

/** How long the daily counts are kept, the same as the showcase and block counts. */
export const SLIDER_COUNT_RETENTION = { months: 13 } as const;

/** The fields of the request body; any other is refused. */
export const SLIDER_REQUEST_FIELDS: readonly string[] = ['device', 'events'];
/** The fields of one event; any other is refused. */
export const SLIDER_EVENT_FIELDS: readonly string[] = ['sliderId', 'slideId', 'type'];

/** One reported event: a slide of a slider was seen or clicked. */
export interface SliderEvent {
  readonly sliderId: Id<'StorefrontSlider'>;
  readonly slideId: string;
  readonly type: SliderEventType;
}

const isEventType = (value: unknown): value is SliderEventType =>
  typeof value === 'string' && (SLIDER_EVENT_TYPES as readonly string[]).includes(value);

const isDevice = (value: unknown): value is SliderDevice =>
  typeof value === 'string' && (SLIDER_DEVICES as readonly string[]).includes(value);

/**
 * Reads a request body's `device` and `events`: `device` one of {@link SLIDER_DEVICES}; 1 to
 * {@link MAX_SLIDER_EVENTS} closed objects, each a canonical UUIDv7 `sliderId` and `slideId` and a
 * `type` of {@link SLIDER_EVENT_TYPES}, naming at most {@link MAX_SLIDERS_PER_REQUEST} sliders.
 * Identical events of one request count once (order of first appearance kept). A problem names the
 * event by its index and never repeats a value.
 */
export function readSliderEvents(
  device: unknown,
  events: unknown,
):
  | {
      readonly ok: true;
      readonly device: SliderDevice;
      readonly events: readonly SliderEvent[];
    }
  | { readonly ok: false; readonly fields: BlockFieldProblem[] } {
  const fields: BlockFieldProblem[] = [];
  if (device === undefined) fields.push({ path: 'device', code: 'required' });
  else if (!isDevice(device)) fields.push({ path: 'device', code: 'one-of' });
  if (events === undefined) fields.push({ path: 'events', code: 'required' });
  else if (!Array.isArray(events)) fields.push({ path: 'events', code: 'type' });
  else if (events.length < 1) fields.push({ path: 'events', code: 'too-few' });
  else if (events.length > MAX_SLIDER_EVENTS) fields.push({ path: 'events', code: 'too-many' });
  if (fields.length > 0 || !Array.isArray(events) || !isDevice(device))
    return { ok: false, fields };

  const seen = new Set<string>();
  const kept: SliderEvent[] = [];
  events.forEach((entry: unknown, index) => {
    const at = (name: string) => `events.${index}.${name}`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      fields.push({ path: `events.${index}`, code: 'type' });
      return;
    }
    const record = entry as Record<string, unknown>;
    if (Object.keys(record).some((key) => !SLIDER_EVENT_FIELDS.includes(key))) {
      fields.push({ path: `events.${index}`, code: 'unknown-field' });
    }
    const sliderId = idOf<'StorefrontSlider'>(record.sliderId, at('sliderId'), fields);
    const slideId = idOf<'StorefrontSlide'>(record.slideId, at('slideId'), fields);
    const type = record.type;
    if (type === undefined) fields.push({ path: at('type'), code: 'required' });
    else if (!isEventType(type)) fields.push({ path: at('type'), code: 'one-of' });
    if (sliderId === null || slideId === null || !isEventType(type)) return;
    const key = `${sliderId}|${slideId}|${type}`;
    if (seen.has(key)) return;
    seen.add(key);
    kept.push({ sliderId, slideId, type });
  });
  if (fields.length > 0) return { ok: false, fields };
  if (new Set(kept.map((event) => event.sliderId)).size > MAX_SLIDERS_PER_REQUEST) {
    return { ok: false, fields: [{ path: 'events', code: 'too-many-sliders' }] };
  }
  return { ok: true, device, events: kept };
}

/** The counts one request adds to one slide of one slider, on one device class and day. */
export interface SliderCountIncrement {
  readonly sliderId: Id<'StorefrontSlider'>;
  readonly slideId: string;
  readonly impressions: number;
  readonly clicks: number;
}

/** Groups the events by slider and slide, ordered by ids so concurrent requests lock rows alike. */
export function sliderIncrementsOf(events: readonly SliderEvent[]): SliderCountIncrement[] {
  const bySlide = new Map<
    string,
    { sliderId: Id<'StorefrontSlider'>; slideId: string; impressions: number; clicks: number }
  >();
  for (const event of events) {
    const key = `${event.sliderId}|${event.slideId}`;
    const row = bySlide.get(key) ?? {
      sliderId: event.sliderId,
      slideId: event.slideId,
      impressions: 0,
      clicks: 0,
    };
    if (event.type === 'impression') row.impressions += 1;
    else row.clicks += 1;
    bySlide.set(key, row);
  }
  return [...bySlide.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, row]) => ({ ...row }));
}

// The admin read: the numbers of up to 100 sliders (the Sliders list) or of the one slider of the
// editor, over a span of days, per slide and device, and per day.

/** The longest span of days one stats read may ask for. */
export const MAX_SLIDER_STATS_DAYS = 92;
/** The most sliders one stats read may name (a Market holds at most 100 that are not archived). */
export const MAX_SLIDER_STATS_IDS = 100;

/** The query fields of a stats read; any other is refused. */
export const SLIDER_STATS_FIELDS: readonly string[] = ['ids', 'from', 'to'];

export interface SliderStatsQuery {
  readonly sliderIds: readonly Id<'StorefrontSlider'>[];
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
}

/** The sums of one slide of one slider on one device class over the span, as the store adds them. */
export interface SliderSlideDeviceRow {
  readonly sliderId: string;
  readonly slideId: string;
  readonly device: SliderDevice;
  readonly impressions: number;
  readonly clicks: number;
}

/** The sums of one slider on one UTC day, every slide and device together. */
export interface SliderDayRow {
  readonly sliderId: string;
  readonly day: Temporal.PlainDate;
  readonly impressions: number;
  readonly clicks: number;
}

export interface SliderCounts {
  readonly impressions: number;
  readonly clicks: number;
}

/** One slide's numbers over the span: in all, and per device class. */
export interface SliderSlideStats extends SliderCounts {
  readonly slideId: string;
  readonly phone: SliderCounts;
  readonly desktop: SliderCounts;
}

/** One slider's numbers over the span. */
export interface SliderStats extends SliderCounts {
  readonly sliderId: string;
  readonly phone: SliderCounts;
  readonly desktop: SliderCounts;
  /** Every slide that has a count, most seen first (then by id), slides removed since included. */
  readonly slides: readonly SliderSlideStats[];
  /** The days that have a count, in order. */
  readonly days: readonly ({ readonly day: Temporal.PlainDate } & SliderCounts)[];
}

/**
 * Reads a stats query: `ids`, 1 to {@link MAX_SLIDER_STATS_IDS} canonical UUIDv7 slider ids joined
 * by commas (repeats count once), and two calendar days `from` and `to` (YYYY-MM-DD, UTC), `from`
 * not after `to` and at most {@link MAX_SLIDER_STATS_DAYS} days apart, both included. Each field
 * is given once.
 */
export function readSliderStatsQuery(
  query: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly query: SliderStatsQuery }
  | { readonly ok: false; readonly fields: BlockFieldProblem[] } {
  const fields: BlockFieldProblem[] = [];
  if (Object.keys(query).some((key) => !SLIDER_STATS_FIELDS.includes(key))) {
    fields.push({ path: '', code: 'unknown-field' });
  }
  for (const key of SLIDER_STATS_FIELDS) {
    if (Array.isArray(query[key])) fields.push({ path: key, code: 'type' });
  }
  if (fields.length > 0) return { ok: false, fields };

  let sliderIds: Id<'StorefrontSlider'>[] | null = null;
  const raw = query.ids;
  if (raw === undefined) fields.push({ path: 'ids', code: 'required' });
  else if (typeof raw !== 'string') fields.push({ path: 'ids', code: 'type' });
  else {
    const parts = raw.split(',');
    if (parts.length > MAX_SLIDER_STATS_IDS) fields.push({ path: 'ids', code: 'too-many' });
    else {
      const parsed = parts.map((part) => idOf<'StorefrontSlider'>(part, 'ids', []));
      if (parsed.some((value) => value === null)) fields.push({ path: 'ids', code: 'format' });
      else sliderIds = [...new Set(parsed as Id<'StorefrontSlider'>[])];
    }
  }
  const from = dayOf(query.from, 'from', fields);
  const to = dayOf(query.to, 'to', fields);
  if (sliderIds === null || from === null || to === null) return { ok: false, fields };
  if (Temporal.PlainDate.compare(from, to) > 0) {
    return { ok: false, fields: [{ path: 'to', code: 'before-from' }] };
  }
  if (from.until(to).days + 1 > MAX_SLIDER_STATS_DAYS) {
    return { ok: false, fields: [{ path: 'to', code: 'span-too-long' }] };
  }
  return { ok: true, query: { sliderIds, from, to } };
}

const ZERO: SliderCounts = { impressions: 0, clicks: 0 };
const plus = (a: SliderCounts, b: SliderCounts): SliderCounts => ({
  impressions: a.impressions + b.impressions,
  clicks: a.clicks + b.clicks,
});

/**
 * One entry per asked slider, in the order asked: its totals, per device class, per slide and per
 * day. A slider with no count over the span answers zeros and empty lists, so a list shows 0, not
 * a gap.
 */
export function sliderStatsOf(
  sliderIds: readonly string[],
  slideRows: readonly SliderSlideDeviceRow[],
  dayRows: readonly SliderDayRow[],
): SliderStats[] {
  return sliderIds.map((sliderId) => {
    const slides = new Map<string, { phone: SliderCounts; desktop: SliderCounts }>();
    for (const row of slideRows) {
      if (row.sliderId !== sliderId) continue;
      const entry = slides.get(row.slideId) ?? { phone: ZERO, desktop: ZERO };
      entry[row.device] = plus(entry[row.device], row);
      slides.set(row.slideId, entry);
    }
    const perSlide: SliderSlideStats[] = [...slides.entries()]
      .map(([slideId, { phone, desktop }]) => ({
        slideId,
        ...plus(phone, desktop),
        phone,
        desktop,
      }))
      .sort((a, b) =>
        b.impressions !== a.impressions
          ? b.impressions - a.impressions
          : a.slideId < b.slideId
            ? -1
            : a.slideId > b.slideId
              ? 1
              : 0,
      );
    const phone = perSlide.reduce((sum, slide) => plus(sum, slide.phone), ZERO);
    const desktop = perSlide.reduce((sum, slide) => plus(sum, slide.desktop), ZERO);
    const days = dayRows
      .filter((row) => row.sliderId === sliderId)
      .sort((a, b) => Temporal.PlainDate.compare(a.day, b.day))
      .map(({ day, impressions, clicks }) => ({ day, impressions, clicks }));
    return { sliderId, ...plus(phone, desktop), phone, desktop, slides: perSlide, days };
  });
}
