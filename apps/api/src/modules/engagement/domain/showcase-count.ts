import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { dayOf, idOf, type BlockFieldProblem } from './block-count';

// Showcase counts (showcases phase 5, stats). How often each showcase of the library (CMS >
// Showcases) was shown and clicked, as two numbers per (Market, showcase, UTC day), wherever it is
// placed. Aggregate only, like the block counts: an event is never stored, and nothing identifies
// who sent it (no account, guest token, cookie, IP address or user agent is read or kept). The
// numbers are for the admin only; they never feed a ranking, a source or a payout (design section 8).

// `cart-add` (related products phase 4): a card of the showcase was put in the cart. Counted as
// one number per showcase and day, never with a product, account or cart. An `impression` may say
// it was drawn from the showcase's fallback source (`fallback: true`), counted again in
// `fallbackImpressions` so the admin sees how often the main source had too few products.
export const SHOWCASE_EVENT_TYPES = ['impression', 'click', 'cart-add'] as const;
export type ShowcaseEventType = (typeof SHOWCASE_EVENT_TYPES)[number];

/** The most events one request may carry (8 showcases, each shown and clicked). */
export const MAX_SHOWCASE_EVENTS = 16;

/**
 * The most distinct showcases one request may name: a page holds at most 8, and storefront is
 * asked once per request for all of them, so a request cannot fan out into a larger read.
 */
export const MAX_SHOWCASES_PER_REQUEST = 8;

/** How long the daily counts are kept, the same as the block counts. */
export const SHOWCASE_COUNT_RETENTION = { months: 13 } as const;

/** The only field of the request body. */
export const SHOWCASE_REQUEST_FIELDS: readonly string[] = ['events'];
/** The fields of one event; any other is refused. */
export const SHOWCASE_EVENT_FIELDS: readonly string[] = ['showcaseId', 'type', 'fallback'];

/** One reported event: a showcase was shown or clicked. */
export interface ShowcaseEvent {
  readonly showcaseId: Id<'StorefrontShowcase'>;
  readonly type: ShowcaseEventType;
  /** An impression of the fallback source; false for every other event. */
  readonly fallback: boolean;
}

const isEventType = (value: unknown): value is ShowcaseEventType =>
  typeof value === 'string' && (SHOWCASE_EVENT_TYPES as readonly string[]).includes(value);

/**
 * Reads the `events` of a request body: 1 to {@link MAX_SHOWCASE_EVENTS} closed objects, each a
 * canonical UUIDv7 `showcaseId` and a `type` of {@link SHOWCASE_EVENT_TYPES}, naming at most
 * {@link MAX_SHOWCASES_PER_REQUEST} showcases. Identical events of one request count once (order
 * of first appearance kept). A problem names the event by its index and never repeats a value.
 */
export function readShowcaseEvents(
  events: unknown,
):
  | { readonly ok: true; readonly events: readonly ShowcaseEvent[] }
  | { readonly ok: false; readonly fields: BlockFieldProblem[] } {
  if (events === undefined) return { ok: false, fields: [{ path: 'events', code: 'required' }] };
  if (!Array.isArray(events)) return { ok: false, fields: [{ path: 'events', code: 'type' }] };
  if (events.length < 1) return { ok: false, fields: [{ path: 'events', code: 'too-few' }] };
  if (events.length > MAX_SHOWCASE_EVENTS) {
    return { ok: false, fields: [{ path: 'events', code: 'too-many' }] };
  }

  const fields: BlockFieldProblem[] = [];
  const seen = new Set<string>();
  const kept: ShowcaseEvent[] = [];
  events.forEach((entry: unknown, index) => {
    const at = (name: string) => `events.${index}.${name}`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      fields.push({ path: `events.${index}`, code: 'type' });
      return;
    }
    const record = entry as Record<string, unknown>;
    if (Object.keys(record).some((key) => !SHOWCASE_EVENT_FIELDS.includes(key))) {
      fields.push({ path: `events.${index}`, code: 'unknown-field' });
    }
    const showcaseId = idOf<'StorefrontShowcase'>(record.showcaseId, at('showcaseId'), fields);
    const type = record.type;
    if (type === undefined) fields.push({ path: at('type'), code: 'required' });
    else if (!isEventType(type)) fields.push({ path: at('type'), code: 'one-of' });
    // `fallback` is a boolean, and only an impression may carry it as true.
    const fallback = record.fallback;
    if (fallback !== undefined && typeof fallback !== 'boolean') {
      fields.push({ path: at('fallback'), code: 'type' });
    } else if (fallback === true && type !== 'impression') {
      fields.push({ path: at('fallback'), code: 'impression-only' });
    }
    if (showcaseId === null || !isEventType(type)) return;
    // One showcase is shown once per request, from its source or its fallback: the first wins.
    const key = `${showcaseId}|${type}`;
    if (seen.has(key)) return;
    seen.add(key);
    kept.push({ showcaseId, type, fallback: fallback === true });
  });
  if (fields.length > 0) return { ok: false, fields };
  if (new Set(kept.map((event) => event.showcaseId)).size > MAX_SHOWCASES_PER_REQUEST) {
    return { ok: false, fields: [{ path: 'events', code: 'too-many-showcases' }] };
  }
  return { ok: true, events: kept };
}

/** The counts one request adds to one showcase on one day. */
export interface ShowcaseCountIncrement {
  readonly showcaseId: Id<'StorefrontShowcase'>;
  readonly impressions: number;
  readonly clicks: number;
  readonly cartAdds: number;
  /** Of `impressions`, those drawn from the fallback source. */
  readonly fallbackImpressions: number;
}

/** Groups the events by showcase, ordered by id so concurrent requests lock rows alike. */
export function showcaseIncrementsOf(events: readonly ShowcaseEvent[]): ShowcaseCountIncrement[] {
  const byShowcase = new Map<
    string,
    { impressions: number; clicks: number; cartAdds: number; fallbackImpressions: number }
  >();
  for (const event of events) {
    const row = byShowcase.get(event.showcaseId) ?? {
      impressions: 0,
      clicks: 0,
      cartAdds: 0,
      fallbackImpressions: 0,
    };
    if (event.type === 'impression') {
      row.impressions += 1;
      if (event.fallback) row.fallbackImpressions += 1;
    } else if (event.type === 'click') row.clicks += 1;
    else row.cartAdds += 1;
    byShowcase.set(event.showcaseId, row);
  }
  return [...byShowcase.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([showcaseId, row]) => ({
      showcaseId: showcaseId as Id<'StorefrontShowcase'>,
      ...row,
    }));
}

// The admin read: the daily numbers of up to 100 showcases (one page of the Showcases list, or
// the one showcase of the edit page) over a span of days.

/** The longest span of days one stats read may ask for. */
export const MAX_SHOWCASE_STATS_DAYS = 92;
/** The most showcases one stats read may name (the longest page of a super list). */
export const MAX_SHOWCASE_STATS_IDS = 100;

/** The query fields of a stats read; any other is refused. */
export const SHOWCASE_STATS_FIELDS: readonly string[] = ['ids', 'from', 'to'];

export interface ShowcaseStatsQuery {
  readonly showcaseIds: readonly Id<'StorefrontShowcase'>[];
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
}

/** The counts of one showcase on one UTC day, as stored. */
export interface ShowcaseCountRow {
  readonly showcaseId: string;
  readonly day: Temporal.PlainDate;
  readonly impressions: number;
  readonly clicks: number;
  readonly cartAdds: number;
  readonly fallbackImpressions: number;
}

/** One showcase's numbers over the span: the totals and each day that has a count. */
export interface ShowcaseStats {
  readonly showcaseId: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly cartAdds: number;
  readonly fallbackImpressions: number;
  readonly days: readonly {
    readonly day: Temporal.PlainDate;
    readonly impressions: number;
    readonly clicks: number;
    readonly cartAdds: number;
    readonly fallbackImpressions: number;
  }[];
}

/**
 * Reads a stats query: `ids`, 1 to {@link MAX_SHOWCASE_STATS_IDS} canonical UUIDv7 showcase ids
 * joined by commas (repeats count once), and two calendar days `from` and `to` (YYYY-MM-DD, UTC),
 * `from` not after `to` and at most {@link MAX_SHOWCASE_STATS_DAYS} days apart, both included.
 * Each field is given once.
 */
export function readShowcaseStatsQuery(
  query: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly query: ShowcaseStatsQuery }
  | { readonly ok: false; readonly fields: BlockFieldProblem[] } {
  const fields: BlockFieldProblem[] = [];
  if (Object.keys(query).some((key) => !SHOWCASE_STATS_FIELDS.includes(key))) {
    fields.push({ path: '', code: 'unknown-field' });
  }
  for (const key of SHOWCASE_STATS_FIELDS) {
    if (Array.isArray(query[key])) fields.push({ path: key, code: 'type' });
  }
  if (fields.length > 0) return { ok: false, fields };

  let showcaseIds: Id<'StorefrontShowcase'>[] | null = null;
  const raw = query.ids;
  if (raw === undefined) fields.push({ path: 'ids', code: 'required' });
  else if (typeof raw !== 'string') fields.push({ path: 'ids', code: 'type' });
  else {
    const parts = raw.split(',');
    if (parts.length > MAX_SHOWCASE_STATS_IDS) fields.push({ path: 'ids', code: 'too-many' });
    else {
      const parsed = parts.map((part) => idOf<'StorefrontShowcase'>(part, 'ids', []));
      if (parsed.some((value) => value === null)) fields.push({ path: 'ids', code: 'format' });
      else showcaseIds = [...new Set(parsed as Id<'StorefrontShowcase'>[])];
    }
  }
  const from = dayOf(query.from, 'from', fields);
  const to = dayOf(query.to, 'to', fields);
  if (showcaseIds === null || from === null || to === null) return { ok: false, fields };
  if (Temporal.PlainDate.compare(from, to) > 0) {
    return { ok: false, fields: [{ path: 'to', code: 'before-from' }] };
  }
  if (from.until(to).days + 1 > MAX_SHOWCASE_STATS_DAYS) {
    return { ok: false, fields: [{ path: 'to', code: 'span-too-long' }] };
  }
  return { ok: true, query: { showcaseIds, from, to } };
}

/**
 * One entry per asked showcase, in the order asked: its totals and the days that have a count, in
 * order. A showcase with no count over the span answers zeros, so the list shows 0, not a gap.
 */
export function showcaseStatsOf(
  showcaseIds: readonly string[],
  rows: readonly ShowcaseCountRow[],
): ShowcaseStats[] {
  const byShowcase = new Map<string, ShowcaseCountRow[]>();
  for (const row of rows) {
    byShowcase.set(row.showcaseId, [...(byShowcase.get(row.showcaseId) ?? []), row]);
  }
  return showcaseIds.map((showcaseId) => {
    const sorted = [...(byShowcase.get(showcaseId) ?? [])].sort((a, b) =>
      Temporal.PlainDate.compare(a.day, b.day),
    );
    return {
      showcaseId,
      impressions: sorted.reduce((sum, row) => sum + row.impressions, 0),
      clicks: sorted.reduce((sum, row) => sum + row.clicks, 0),
      cartAdds: sorted.reduce((sum, row) => sum + row.cartAdds, 0),
      fallbackImpressions: sorted.reduce((sum, row) => sum + row.fallbackImpressions, 0),
      days: sorted.map(({ day, impressions, clicks, cartAdds, fallbackImpressions }) => ({
        day,
        impressions,
        clicks,
        cartAdds,
        fallbackImpressions,
      })),
    };
  });
}
