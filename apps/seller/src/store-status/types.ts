// What the store is doing now, for the status control on every page (apps/api sellers,
// store-status.controller.ts; ADR-0064). Instants are ISO text; the store's own zone says the time.

import type { StoreClosing } from '../store-hours/closing/types.ts';
import { isKnownZone } from '../price/zone-time.ts';

export const STATUS_BUSY_PATH = 'sellers/store-status/busy';
export const STATUS_PAUSE_PATH = 'sellers/store-status/pause';

/** Why a store pauses, as the API takes them; Mondapac reads it, buyers never do. */
export const PAUSE_REASONS = [
  'too-many-orders',
  'short-staffed',
  'out-of-stock',
  'equipment',
  'other',
] as const;

export interface OpenTime {
  readonly start: string;
  readonly end: string;
}

export interface ShortStatus {
  readonly id: string;
  readonly kind: 'busy' | 'paused';
  readonly until: string;
  /** Busy only. */
  readonly extraMinutes: number | null;
}

export interface StoreStatusNow {
  /** The Market's switch (R18): off, nothing of the status shows. */
  readonly enabled: boolean;
  readonly zone: string;
  readonly status: 'open' | 'busy' | 'paused' | 'closed';
  readonly openNow: boolean;
  /** When this answer stops being right by itself. */
  readonly changesAt: string | null;
  readonly shortStatus: ShortStatus | null;
  /** In force or planned. */
  readonly closedDays: StoreClosing | null;
  /** The latest a busy time or a pause may last. */
  readonly latestShortEnd: string;
  /** The open time ahead as if no busy time or pause ran, past `latestShortEnd`. */
  readonly openTimes: readonly OpenTime[];
  readonly limits: {
    readonly periodsPerDayMax: number;
    readonly specialDaysMax: number;
    readonly daysAheadMax: number;
    readonly closedDaysMax: number;
    readonly pauseMaxMinutes: number;
    readonly busyStepsMinutes: readonly number[];
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const text = (value: unknown): value is string => typeof value === 'string';
const instant = (value: unknown): value is string =>
  text(value) && !Number.isNaN(Date.parse(value));
const STATUSES: readonly unknown[] = ['open', 'busy', 'paused', 'closed'];

const isShort = (value: unknown): boolean =>
  value === null ||
  (isRecord(value) &&
    text(value['id']) &&
    instant(value['until']) &&
    (value['kind'] === 'paused' ||
      (value['kind'] === 'busy' && Number.isInteger(value['extraMinutes']))));
const isClosing = (value: unknown): boolean =>
  value === null ||
  (isRecord(value) &&
    text(value['id']) &&
    text(value['firstDate']) &&
    text(value['lastDate']) &&
    (value['message'] === null || text(value['message'])));

/** The answer checked; null when malformed. */
export function storeStatusNowOf(value: unknown): StoreStatusNow | null {
  if (!isRecord(value)) return null;
  const { limits, openTimes } = value;
  const whole =
    typeof value['enabled'] === 'boolean' &&
    text(value['zone']) &&
    isKnownZone(value['zone']) &&
    STATUSES.includes(value['status']) &&
    typeof value['openNow'] === 'boolean' &&
    (value['changesAt'] === null || instant(value['changesAt'])) &&
    isShort(value['shortStatus']) &&
    isClosing(value['closedDays']) &&
    instant(value['latestShortEnd']) &&
    Array.isArray(openTimes) &&
    openTimes.every(
      (one: unknown) => isRecord(one) && instant(one['start']) && instant(one['end']),
    ) &&
    isRecord(limits) &&
    ['daysAheadMax', 'closedDaysMax', 'pauseMaxMinutes'].every((key) =>
      Number.isInteger(limits[key]),
    ) &&
    Array.isArray(limits['busyStepsMinutes']) &&
    limits['busyStepsMinutes'].every((one: unknown) => Number.isInteger(one));
  return whole ? (value as unknown as StoreStatusNow) : null;
}

/** When buyers find the store open again if it stops until `until`; null: no opening is known. */
export function backAt(openTimes: readonly OpenTime[], until: number): number | null {
  const next = openTimes.find((one) => Date.parse(one.end) > until);
  return next === undefined ? null : Math.max(Date.parse(next.start), until);
}

/** The lengths offered for a busy time or a pause, in minutes; null: until the store opens next. */
const LENGTHS = [30, 60, 120] as const;

/** Those the API takes at `now`: none that lasts past the store's next opening. */
export function lengthsAt(view: StoreStatusNow, now: number): readonly (number | null)[] {
  const latest = Date.parse(view.latestShortEnd);
  return [
    ...LENGTHS.filter(
      (minutes) => minutes <= view.limits.pauseMaxMinutes && now + minutes * 60_000 < latest,
    ),
    null,
  ];
}

/** The instant a chosen length ends at. */
export const endOf = (view: StoreStatusNow, minutes: number | null, now: number): number =>
  minutes === null ? Date.parse(view.latestShortEnd) : now + minutes * 60_000;
