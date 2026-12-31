import type { PagedInstantRange, PagedQuery } from '@mondapac/ui';
import { isDatePreset, presetRange } from '../sales/date-presets.ts';
import { DAY, startOfDay } from '../sales/day-start.ts';
import { isUuid, VIEWS } from './types.ts';

// What the URL of the Activity page holds: the view, the filters and the opened record, so a link
// shows another admin the same rows. The search text is left out, because it may be anything a
// person pasted. Pure, so it is tested without a page.

export const START_WHEN = 'last-30-days';
/** In the URL only: no time filter. Without `when` the page opens with the last 30 days. */
const ALL_TIME = 'all';

type Filters = Readonly<Record<string, string>>;
export type ActivityQuery = Pick<PagedQuery, 'tab' | 'filters'>;
export interface ActivityAddress extends ActivityQuery {
  /** The opened record. */
  readonly entry: string | null;
}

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

/** The filters of the list, in the order of the filter panel, and what each may hold. */
const FILTERS: readonly (readonly [string, (value: string) => boolean])[] = [
  ['when', (value) => isDatePreset(value) || daysOf(value) !== null],
  ['actor', isUuid],
  ['actorType', (value) => ACTOR_TYPES.includes(value)],
  ['area', (value) => CODE.test(value)],
  ['module', (value) => CODE.test(value)],
  ['action', (value) => CODE.test(value)],
  ['seller', isUuid],
  ['targetType', (value) => CODE.test(value)],
  ['target', (value) => TARGET.test(value)],
  ['request', (value) => REQUEST.test(value)],
];

/** One record or one request is looked for over all time, unless the link says otherwise. */
const isPinned = (filters: Filters): boolean =>
  filters['target'] !== undefined || filters['request'] !== undefined;

/** Reads the address; what is not valid is left out. */
export function readAddress(params: URLSearchParams): ActivityAddress {
  const given: Record<string, string> = {};
  for (const [name, accepts] of FILTERS) {
    const value = params.get(name)?.trim() ?? '';
    if (value !== '' && accepts(value)) given[name] = value;
  }
  const filters =
    given['when'] !== undefined || params.get('when') === ALL_TIME || isPinned(given)
      ? given
      : { when: START_WHEN, ...given };
  const view = params.get('view');
  const entry = params.get('entry')?.trim().toLowerCase() ?? '';
  return {
    tab: VIEWS.find((one) => one === view) ?? 'all',
    filters,
    entry: isUuid(entry) ? entry : null,
  };
}

/** The query string of what the list shows and the opened record ('' for the page as it opens). */
export function writeAddress({ tab, filters, entry }: ActivityAddress): string {
  const params = new URLSearchParams();
  if (tab !== 'all') params.set('view', tab);
  for (const [name] of FILTERS) {
    const value = filters[name];
    if (value === undefined) {
      if (name === 'when' && !isPinned(filters)) params.set(name, ALL_TIME);
    } else if (name !== 'when' || value !== START_WHEN || isPinned(filters)) {
      params.set(name, value);
    }
  }
  if (entry !== null) params.set('entry', entry);
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}
