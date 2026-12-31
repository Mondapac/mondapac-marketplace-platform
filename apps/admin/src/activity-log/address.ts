import type { PagedInstantRange } from '@mondapac/ui';
import { isDatePreset, presetRange } from '../sales/date-presets.ts';
import { DAY, startOfDay } from '../sales/day-start.ts';
import { addressFormat, type AddressQuery } from './list-address.ts';
import { isUuid, VIEWS } from './types.ts';

// The URL of the Activity page (list-address.ts says what it holds and what it leaves out).

export { START_WHEN } from './list-address.ts';
export type ActivityQuery = AddressQuery;

const CODE = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*$/;
const RANGE = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;
export const TARGET = /^[A-Za-z0-9._:-]{1,128}$/;
export const REQUEST = /^[A-Za-z0-9._-]{8,128}$/;
const ACTOR_TYPES = ['account', 'anonymous', 'system'];

const isDay = (text: string): boolean => DAY.test(text) && startOfDay(text, 'UTC') !== null;

/** The two days of a range of its own ("2026-12-01..2026-12-31", both included), or null. */
export function daysOf(when: string): { readonly from: string; readonly to: string } | null {
  const [, from, to] = RANGE.exec(when) ?? [];
  if (from === undefined || to === undefined || !isDay(from) || !isDay(to)) return null;
  return from <= to ? { from, to } : null;
}

/** The instants of a `when` value on the clock of a zone; null when it is none. */
export function whenRange(when: string, zone: string, now: Date): PagedInstantRange | null {
  if (isDatePreset(when)) return presetRange(when, zone, now);
  const days = daysOf(when);
  if (days === null) return null;
  const from = startOfDay(days.from, zone);
  const to = startOfDay(days.to, zone, 1);
  return from === null || to === null ? null : { from, to };
}

/** A preset or a range of days, as the `when` filter holds it. */
export const isWhen = (value: string): boolean => isDatePreset(value) || daysOf(value) !== null;

export const ACTIVITY_ADDRESS = addressFormat({
  views: VIEWS,
  entry: 'entry',
  filters: [
    ['when', isWhen],
    ['actor', isUuid],
    ['actorType', (value) => ACTOR_TYPES.includes(value)],
    ['area', (value) => CODE.test(value)],
    ['module', (value) => CODE.test(value)],
    ['action', (value) => CODE.test(value)],
    ['seller', isUuid],
    ['targetType', (value) => CODE.test(value)],
    ['target', (value) => TARGET.test(value)],
    ['request', (value) => REQUEST.test(value)],
  ],
  // One record or one request is looked for over all time.
  isPinned: (filters) => filters['target'] !== undefined || filters['request'] !== undefined,
});
