// Where the seller map is and what its address holds (ADR-0074 decision 8): the state, the service
// area, the period and the business activity, never a postcode. A link of the Sellers list is made
// here too, in the words `mapFiltersFromAddress` reads.

import { periodQuery, type KpiSelection } from '../dashboard/kpi-range.ts';
import type { MapReason, MapSelection, MapStatus } from '../sellers/seller-map-filters.ts';
import type { MapTotals } from './types.ts';

export const SELLER_MAP_HREF = '/analytics/seller-map';
export const MAP_POSTCODES_HREF = '/analytics/seller-map/postcodes';

/** The level: the country (both null), a region, or a service area with its region. */
export interface MapPlace {
  readonly region: string | null;
  readonly area: string | null;
}

export const COUNTRY: MapPlace = { region: null, area: null };
export const samePlace = (a: MapPlace, b: MapPlace): boolean =>
  a.region === b.region && a.area === b.area;

/** What the map shows of a place: the sellers, what they sold, or how far the next one is. */
export const MAP_VIEWS = ['activity', 'sales', 'coverage'] as const;
export type MapView = (typeof MAP_VIEWS)[number];

export interface MapAddress {
  /** Null: the address names no level, so the page picks the one that fits. */
  readonly place: MapPlace | null;
  readonly activityId: string | null;
  readonly view: MapView;
}

const REGION = /^[A-Z0-9]{1,3}$/;
const AREA = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ACTIVITY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads an address; anything the page does not know is left out. */
export function mapAddressOf(params: URLSearchParams): MapAddress {
  const take = (name: string, pattern: RegExp): string | null => {
    const value = params.get(name);
    return value !== null && pattern.test(value) ? value : null;
  };
  const region = take('region', REGION);
  const area = take('area', AREA);
  const named = region !== null || area !== null || params.get('level') === 'country';
  return {
    place: named ? { region, area } : null,
    activityId: take('activity', ACTIVITY),
    view: MAP_VIEWS.find((view) => view === params.get('view')) ?? 'activity',
  };
}

/** The address of a level. The country says so, or a shared link would open the fitting level. */
export function mapHref(
  place: MapPlace | null,
  activityId: string | null,
  selection: KpiSelection,
  view: MapView = 'activity',
): string {
  const params = periodQuery(selection);
  if (view !== 'activity') params.set('view', view);
  if (place !== null && samePlace(place, COUNTRY)) params.set('level', 'country');
  if (place?.region != null) params.set('region', place.region);
  if (place?.area != null) params.set('area', place.area);
  if (activityId !== null) params.set('activity', activityId);
  return `${SELLER_MAP_HREF}?${params.toString()}`;
}

/** The full list of postcodes of a service area, "Show all" of the Sales and Coverage views. */
export function postcodesHref(
  tab: 'all' | 'far' | 'sales',
  place: MapPlace,
  activityId: string | null,
  period: KpiSelection,
): string {
  const params = periodQuery(period);
  if (tab !== 'all') params.set('tab', tab);
  if (place.region !== null) params.set('region', place.region);
  if (place.area !== null) params.set('area', place.area);
  if (activityId !== null) params.set('activity', activityId);
  return `${MAP_POSTCODES_HREF}?${params.toString()}`;
}

/** The level a page without one opens at: the only region or service area that has sellers. */
export function fittingPlace({ scope, rows }: MapTotals): MapPlace | null {
  const used = rows.filter(({ counts }) => counts.approved + counts.waiting + counts.suspended > 0);
  const [only] = used;
  if (used.length !== 1 || only === undefined || only.code === null) return null;
  if (only.kind === 'region') return { region: only.code, area: null };
  return only.kind === 'area' ? { region: scope.region, area: only.code } : null;
}

export interface SellersLink {
  readonly status: MapStatus;
  readonly reason?: MapReason;
  readonly selection?: MapSelection;
}

/** The Sellers list with the sellers behind a figure of this level. */
export function sellersHref(
  { status, reason, selection }: SellersLink,
  place: MapPlace,
  activityId: string | null,
  period: KpiSelection,
): string {
  const params = new URLSearchParams({ map: status });
  if (reason !== undefined) params.set('why', reason);
  if (place.region !== null) params.set('region', place.region);
  if (place.area !== null) params.set('area', place.area);
  if (selection !== undefined) params.set('place', selection);
  if (status === 'selling' || status === 'not-selling') {
    for (const [name, value] of periodQuery(period)) params.set(name, value);
  }
  if (activityId !== null) params.set('activity', activityId);
  return `/sellers?${params.toString()}`;
}
