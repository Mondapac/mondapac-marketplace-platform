import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { dayOf, idOf, type BlockFieldProblem } from './block-count';

// Popup counts (popup upgrade PR 2.1). How often each popup (CMS > Popups) was shown, used (its
// button) and closed by the buyer, as three numbers per (Market, popup, device, UTC day). Aggregate
// only, like the slider counts: an event is never stored, and nothing identifies who sent it (no
// account, guest token, cookie, IP address or user agent is read or kept). `device` is the width
// class of the screen (phone or desktop); it is not a device id. The numbers are for the admin
// only; they never feed the order of popups, an approval or a payout.

export const POPUP_EVENT_TYPES = ['shown', 'used', 'closed'] as const;
export type PopupEventType = (typeof POPUP_EVENT_TYPES)[number];

/** The width class of the buyer's screen when the popup was shown. */
export const POPUP_DEVICES = ['phone', 'desktop'] as const;
export type PopupDevice = (typeof POPUP_DEVICES)[number];

/** How long the daily counts are kept, the same as the slider, showcase and block counts. */
export const POPUP_COUNT_RETENTION = { months: 13 } as const;

/** The fields of the request body; any other is refused. One request reports one event. */
export const POPUP_EVENT_FIELDS: readonly string[] = ['popupId', 'versionNo', 'device', 'type'];

/** The most a popup's version number can be (storefront's MAX_VERSIONS_PER_POPUP). */
export const MAX_POPUP_VERSION_NO = 100;

/** One reported event: the version of a popup the buyer saw was shown, used or closed. */
export interface PopupEvent {
  readonly popupId: Id<'StorefrontPopup'>;
  readonly versionNo: number;
  readonly device: PopupDevice;
  readonly type: PopupEventType;
}

const isEventType = (value: unknown): value is PopupEventType =>
  typeof value === 'string' && (POPUP_EVENT_TYPES as readonly string[]).includes(value);

const isDevice = (value: unknown): value is PopupDevice =>
  typeof value === 'string' && (POPUP_DEVICES as readonly string[]).includes(value);

const isVersionNo = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= MAX_POPUP_VERSION_NO;

/**
 * Reads the fields of a request body: a canonical UUIDv7 `popupId`, a `versionNo` of 1 to
 * {@link MAX_POPUP_VERSION_NO}, a `device` of {@link POPUP_DEVICES} and a `type` of
 * {@link POPUP_EVENT_TYPES}. A problem names the field and never repeats its value.
 */
export function readPopupEvent(
  body: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly event: PopupEvent }
  | { readonly ok: false; readonly fields: BlockFieldProblem[] } {
  const fields: BlockFieldProblem[] = [];
  const { versionNo, device, type } = body;
  const popupId = idOf<'StorefrontPopup'>(body.popupId, 'popupId', fields);
  if (versionNo === undefined) fields.push({ path: 'versionNo', code: 'required' });
  else if (!isVersionNo(versionNo)) fields.push({ path: 'versionNo', code: 'range' });
  if (device === undefined) fields.push({ path: 'device', code: 'required' });
  else if (!isDevice(device)) fields.push({ path: 'device', code: 'one-of' });
  if (type === undefined) fields.push({ path: 'type', code: 'required' });
  else if (!isEventType(type)) fields.push({ path: 'type', code: 'one-of' });
  if (popupId === null || !isVersionNo(versionNo) || !isDevice(device) || !isEventType(type)) {
    return { ok: false, fields };
  }
  return { ok: true, event: { popupId, versionNo, device, type } };
}

// The admin read: the numbers of up to 100 popups (a page of the Popups list) or of the one popup
// of the editor, over a span of days, per device class and per day.

/** The longest span of days one stats read may ask for. */
export const MAX_POPUP_STATS_DAYS = 92;
/** The most popups one stats read may name (the longest page of the list). */
export const MAX_POPUP_STATS_IDS = 100;

/** The query fields of a stats read; any other is refused. */
export const POPUP_STATS_FIELDS: readonly string[] = ['ids', 'from', 'to'];

export interface PopupStatsQuery {
  readonly popupIds: readonly Id<'StorefrontPopup'>[];
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
}

export interface PopupCounts {
  readonly shown: number;
  readonly used: number;
  readonly closed: number;
}

/** The stored counts of one popup on one UTC day and device class. */
export interface PopupDayRow extends PopupCounts {
  readonly popupId: string;
  readonly day: Temporal.PlainDate;
  readonly device: PopupDevice;
}

/** Counts in all, and per device class. */
export interface PopupDeviceCounts extends PopupCounts {
  readonly phone: PopupCounts;
  readonly desktop: PopupCounts;
}

/** One popup's numbers over the span. */
export interface PopupStats extends PopupDeviceCounts {
  readonly popupId: string;
  /** The days that have a count, in order. */
  readonly days: readonly (PopupDeviceCounts & { readonly day: Temporal.PlainDate })[];
}

/**
 * Reads a stats query: `ids`, 1 to {@link MAX_POPUP_STATS_IDS} canonical UUIDv7 popup ids joined by
 * commas (repeats count once), and two calendar days `from` and `to` (YYYY-MM-DD, UTC), `from` not
 * after `to` and at most {@link MAX_POPUP_STATS_DAYS} days, both included. Each field is given once.
 */
export function readPopupStatsQuery(
  query: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly query: PopupStatsQuery }
  | { readonly ok: false; readonly fields: BlockFieldProblem[] } {
  const fields: BlockFieldProblem[] = [];
  if (Object.keys(query).some((key) => !POPUP_STATS_FIELDS.includes(key))) {
    fields.push({ path: '', code: 'unknown-field' });
  }
  for (const key of POPUP_STATS_FIELDS) {
    if (Array.isArray(query[key])) fields.push({ path: key, code: 'type' });
  }
  if (fields.length > 0) return { ok: false, fields };

  let popupIds: Id<'StorefrontPopup'>[] | null = null;
  const raw = query.ids;
  if (raw === undefined) fields.push({ path: 'ids', code: 'required' });
  else if (typeof raw !== 'string') fields.push({ path: 'ids', code: 'type' });
  else {
    const parts = raw.split(',');
    if (parts.length > MAX_POPUP_STATS_IDS) fields.push({ path: 'ids', code: 'too-many' });
    else {
      const parsed = parts.map((part) => idOf<'StorefrontPopup'>(part, 'ids', []));
      if (parsed.some((value) => value === null)) fields.push({ path: 'ids', code: 'format' });
      else popupIds = [...new Set(parsed as Id<'StorefrontPopup'>[])];
    }
  }
  const from = dayOf(query.from, 'from', fields);
  const to = dayOf(query.to, 'to', fields);
  if (popupIds === null || from === null || to === null) return { ok: false, fields };
  if (Temporal.PlainDate.compare(from, to) > 0) {
    return { ok: false, fields: [{ path: 'to', code: 'before-from' }] };
  }
  if (from.until(to).days + 1 > MAX_POPUP_STATS_DAYS) {
    return { ok: false, fields: [{ path: 'to', code: 'span-too-long' }] };
  }
  return { ok: true, query: { popupIds, from, to } };
}

const ZERO: PopupCounts = { shown: 0, used: 0, closed: 0 };
const plus = (a: PopupCounts, b: PopupCounts): PopupCounts => ({
  shown: a.shown + b.shown,
  used: a.used + b.used,
  closed: a.closed + b.closed,
});
const devicesOf = (rows: readonly PopupDayRow[]): PopupDeviceCounts => {
  const sum = (device: PopupDevice) =>
    rows.filter((row) => row.device === device).reduce<PopupCounts>(plus, ZERO);
  const phone = sum('phone');
  const desktop = sum('desktop');
  return { ...plus(phone, desktop), phone, desktop };
};

/**
 * One entry per asked popup, in the order asked: its totals, per device class and per day. A popup
 * with no count over the span answers zeros and no days, so a list shows 0, not a gap.
 */
export function popupStatsOf(
  popupIds: readonly string[],
  rows: readonly PopupDayRow[],
): PopupStats[] {
  const byPopup = new Map<string, PopupDayRow[]>();
  for (const row of rows) {
    const own = byPopup.get(row.popupId);
    if (own === undefined) byPopup.set(row.popupId, [row]);
    else own.push(row);
  }
  return popupIds.map((popupId) => {
    const own = byPopup.get(popupId) ?? [];
    const byDay = new Map<string, PopupDayRow[]>();
    for (const row of own) {
      const key = row.day.toString();
      byDay.set(key, [...(byDay.get(key) ?? []), row]);
    }
    const days = [...byDay.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, dayRows]) => ({ day: Temporal.PlainDate.from(day), ...devicesOf(dayRows) }));
    return { popupId, ...devicesOf(own), days };
  });
}
