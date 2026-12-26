// The filters of the seller map in the Sellers list (seller map PR 4, ADR-0074): state, postcode and
// map status. The list then asks the dashboard module, which knows who sells, for the same rows. A
// postcode is sent in the body only: it is never in an address, a saved filter or a log.

import type { Distances } from '../seller-map/types.ts';
import { isKpiPeriod } from '../dashboard/kpi-types.ts';
import { isMarketDay } from '../dashboard/kpi-range.ts';

export const MAP_FILTERS_PATH = 'dashboard/admin/seller-map/filters';
export const MAP_LIST_PATH = 'dashboard/admin/seller-map/sellers/list';
export const MAP_EXPORT_PATH = 'dashboard/admin/seller-map/sellers/export';

/** Every seller on the map, whatever its status. */
export const ANY_MAP_STATUS = 'any';
export const MAP_STATUSES = [
  ANY_MAP_STATUS,
  'approved',
  'selling',
  'not-selling',
  'waiting',
  'suspended',
] as const;
export type MapStatus = (typeof MAP_STATUSES)[number];
/** Why an approved seller is not selling: each has at most one reason. */
export const MAP_REASONS = ['no-product', 'no-order', 'paused', 'recent'] as const;
export type MapReason = (typeof MAP_REASONS)[number];
export const MAP_SELECTIONS = ['outside-areas', 'not-on-map'] as const;
export type MapSelection = (typeof MAP_SELECTIONS)[number];
/** The days Selling looks at when none are chosen, as on the map. */
export const DEFAULT_MAP_PERIOD = '30d';
/** The longest postcode the API reads. */
export const POSTCODE_MAX = 20;

export const isMapStatus = (value: unknown): value is MapStatus =>
  (MAP_STATUSES as readonly unknown[]).includes(value);
export const isMapSelection = (value: unknown): value is MapSelection =>
  (MAP_SELECTIONS as readonly unknown[]).includes(value);
export const isMapReason = (value: unknown): value is MapReason =>
  (MAP_REASONS as readonly unknown[]).includes(value);
/** The statuses that depend on paid orders, so on a period. */
export const asksWhoSells = (status: string | undefined): boolean =>
  status === 'selling' || status === 'not-selling';

/** The fields of the list's filters that only the seller map can answer. */
export const MAP_FIELDS = [
  'mapStatus',
  'reason',
  'region',
  'selection',
  'postcode',
  'period',
] as const;
export type MapField = (typeof MAP_FIELDS)[number];
export type MapFilters = Partial<Record<MapField, string>>;

/** What `GET dashboard/admin/seller-map/filters` answers: the filters this admin may use. */
export interface MapFilterOptions {
  readonly regionLabel: string | null;
  readonly regions: readonly { readonly code: string; readonly name: string }[];
  /** Null when the admin may not see postcodes. */
  readonly postcodeLabel: string | null;
  /** Null as above, and while the Market's councils are not known. */
  readonly councilLabel: string | null;
  /** The two distances of the Coverage view of the map. */
  readonly coverage: Distances;
  readonly statuses: readonly string[];
  /** The reasons this admin may ask for; the ones about products need their own key. */
  readonly reasons: readonly string[];
  /** The Market's switch for the street map of the map page. */
  readonly mapboxEnabled: boolean;
}

/** The map part of a list's filters; the period only beside a status that depends on it. */
export function mapFiltersOf(filters: MapFilters): MapFilters {
  const { mapStatus, reason, region, selection, postcode, period } = filters;
  return {
    ...(mapStatus === undefined ? {} : { mapStatus }),
    ...(region === undefined ? {} : { region }),
    ...(selection === undefined ? {} : { selection }),
    ...(postcode === undefined ? {} : { postcode }),
    ...(period === undefined || !asksWhoSells(mapStatus) ? {} : { period }),
    // A reason is only about sellers that are not selling.
    ...(reason === undefined || mapStatus !== 'not-selling' ? {} : { reason }),
  };
}

export const hasMapFilter = (filters: MapFilters): boolean =>
  Object.keys(mapFiltersOf(filters)).length > 0;

/** A custom range is kept as one value, `2026-12-01..2026-12-24`. */
export const rangeValue = (from: string, to: string): string => `${from}..${to}`;

/** The two days of a custom range, or null for a preset and anything else. */
export function rangeOf(period: string): { readonly from: string; readonly to: string } | null {
  const [from = '', to = '', ...rest] = period.split('..');
  return rest.length === 0 && isMarketDay(from) && isMarketDay(to) ? { from, to } : null;
}

/** The `map` part of the request body. */
export function mapBody(filters: MapFilters): Record<string, string> {
  const { mapStatus, reason, region, selection, postcode, period } = mapFiltersOf(filters);
  const range = period === undefined ? null : rangeOf(period);
  return {
    ...(mapStatus === undefined || mapStatus === ANY_MAP_STATUS ? {} : { status: mapStatus }),
    ...(reason === undefined ? {} : { reason }),
    ...(region === undefined ? {} : { region }),
    ...(selection === undefined ? {} : { selection }),
    ...(postcode === undefined ? {} : { postcode }),
    ...(period === undefined ? {} : range === null ? { period } : { period: 'custom', ...range }),
  };
}

type Param = string | readonly string[] | undefined;
const REGION = /^[A-Z0-9]{1,3}$/;
const AREA = /^[a-z0-9][a-z0-9-]{0,63}$/;
const matching = (value: Param, pattern: RegExp): string | undefined =>
  typeof value === 'string' && pattern.test(value) ? value : undefined;

/**
 * The filters a link of the seller map opens the Sellers list with:
 * `/sellers?map=selling&region=QLD&area=greater-brisbane&place=not-on-map&period=7d` (or
 * `period=custom&from=&to=`), and `why=no-product` beside `map=not-selling`. `map` is required, `any`
 * for every status. There is no `postcode`: see
 * `keepPostcode`. A value that is not known is left out.
 */
export function mapFiltersFromAddress(
  params: Readonly<Record<string, Param>>,
): MapFilters & { readonly areaCode?: string } {
  const mapStatus = params['map'];
  if (!isMapStatus(mapStatus)) return {};
  const region = matching(params['region'], REGION);
  const areaCode = matching(params['area'], AREA);
  const { place, from, to, period, why } = params;
  const range =
    period === 'custom' && typeof from === 'string' && typeof to === 'string'
      ? rangeValue(from, to)
      : undefined;
  const days = isKpiPeriod(period)
    ? period
    : range !== undefined && rangeOf(range) !== null
      ? range
      : undefined;
  return {
    ...mapFiltersOf({
      mapStatus,
      ...(region === undefined ? {} : { region }),
      ...(isMapReason(why) ? { reason: why } : {}),
      ...(isMapSelection(place) ? { selection: place } : {}),
      ...(days === undefined ? {} : { period: days }),
    }),
    ...(areaCode === undefined ? {} : { areaCode }),
  };
}

const HANDOFF_KEY = 'mp-sellers-postcode';
/** A postcode left by a link that never opened is not picked up later. */
const HANDOFF_MS = 60_000;
let expiry: ReturnType<typeof setTimeout> | undefined;

/** This tab's own storage; null where the browser refuses it. */
function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Hands a postcode of the map page to the Sellers list that opens next in this tab, so that it is
 * never in an address. The list takes it once (`takePostcode`), within a minute.
 */
export function keepPostcode(postcode: string, now: number = Date.now()): void {
  try {
    tabStorage()?.setItem(HANDOFF_KEY, JSON.stringify({ postcode, at: now }));
    // The page did not open: nothing stays behind.
    clearTimeout(expiry);
    expiry = setTimeout(forgetPostcode, HANDOFF_MS);
  } catch {
    // No storage: the list opens without the postcode, and its chips show that.
  }
}

/** The postcode handed over, or undefined. It is removed as it is read. */
export function takePostcode(now: number = Date.now()): string | undefined {
  try {
    const storage = tabStorage();
    const kept = storage?.getItem(HANDOFF_KEY) ?? null;
    if (kept === null) return undefined;
    storage?.removeItem(HANDOFF_KEY);
    const { postcode, at } = JSON.parse(kept) as { postcode?: unknown; at?: unknown };
    const fresh = typeof at === 'number' && now - at >= 0 && now - at < HANDOFF_MS;
    return fresh && typeof postcode === 'string' && postcode.length <= POSTCODE_MAX
      ? postcode
      : undefined;
  } catch {
    return undefined;
  }
}

/** Drops a postcode that no list took: when any other page opens, and at sign-out. */
export function forgetPostcode(): void {
  try {
    tabStorage()?.removeItem(HANDOFF_KEY);
  } catch {
    // No storage: nothing was kept.
  }
}
