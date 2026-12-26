import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { SortDirection } from '../../../platform/list-query';
import type { PeriodRequest, SellerSalesAnswer } from '../../reporting';
import { mapStatusOf } from '../../sellers';
import type {
  MapPostcodeFilter,
  MapPostcodeListRow,
  MapPostcodeSort,
} from '../domain/map-postcodes';
import type { MapScope } from '../domain/seller-map-places';
import type { SellerMapSettings } from './ports/seller-map-source';
import { areaScope, readCoverage } from './seller-map-coverage';
import {
  openMap,
  readSales,
  sellersRefusal,
  sellingOf,
  type MapPart,
  type SellerMapDependencies,
  type SellerMapFailure,
} from './seller-map-flow';
import { paidOrdersOf } from './use-cases/view-seller-map-totals.use-case';

export interface MapPostcodeSelection {
  readonly scope: MapScope;
  readonly period: PeriodRequest;
  readonly filter: MapPostcodeFilter;
  readonly sort: MapPostcodeSort;
  readonly direction: SortDirection;
}

export interface MapPostcodeRows {
  readonly settings: SellerMapSettings;
  readonly areaName: string;
  /** Of the area, by name; empty while the Market's councils are not known. */
  readonly councils: readonly { readonly code: string; readonly name: string }[];
  readonly money:
    { readonly status: 'ok'; readonly currency: string } | { readonly status: 'error' } | null;
  /** Every row the filter keeps, in order. */
  readonly rows: readonly MapPostcodeListRow[];
}

/** What sold where, whatever the business activity; nothing without the money key. */
function salesByPostcode(
  part: MapPart<SellerSalesAnswer>,
  sellers: readonly { readonly sellerId: string; readonly postcode: string | null }[],
): ReadonlyMap<string, bigint> | null {
  if (part?.status !== 'ok') return null;
  const sums = new Map<string, bigint>();
  for (const [sellerId, { goodsAmount }] of part.value.highlight) sums.set(sellerId, goodsAmount);
  const byPostcode = new Map<string, bigint>();
  for (const { sellerId, postcode } of sellers) {
    if (postcode === null) continue;
    byPostcode.set(postcode, (byPostcode.get(postcode) ?? 0n) + (sums.get(sellerId) ?? 0n));
  }
  return byPostcode;
}

/**
 * The postcodes of a service area behind "Show all" of the Sales and Coverage views: every postcode with
 * a shape, with its distance to the nearest seller now and its sales in the period. It names no
 * seller. A column whose key the viewer lacks is null; a view, filter or sort by it is refused, or its
 * order would say what the column does not.
 */
export async function selectMapPostcodes(
  deps: SellerMapDependencies,
  context: CallContext,
  { scope, period, filter, sort, direction }: MapPostcodeSelection,
): Promise<Result<MapPostcodeRows, SellerMapFailure>> {
  const opened = await openMap(deps, context, period);
  if (!opened.ok) return opened;
  const { viewer, map } = opened.value;
  const { geography, settings } = map;
  const { view, activityId, band, council, q } = filter;
  const byDistance = view === 'far' || sort === 'distance' || band !== null || activityId !== null;
  const bySales = view === 'sales' || sort === 'gmv';
  if (!viewer.postcodes || (byDistance && !viewer.products) || (bySales && !viewer.money)) {
    return err({ code: 'access.denied' });
  }
  const valid = areaScope(map, scope);
  if (!valid.ok) return valid;
  const [read, parts] = await Promise.all([
    deps.sellers.sellerMapSellers(context, { activityId }),
    readSales(deps, context, viewer, period),
  ]);
  if (!read.ok) return err(sellersRefusal(read.error));
  const { sellers, areas } = read.value;
  const sums = salesByPostcode(parts.sales, sellers);
  if (bySales && sums === null) return err({ code: 'access.unavailable' });
  const coverage = viewer.products
    ? await readCoverage(deps, context, map, scope, sellers)
    : ok(null);
  if (!coverage.ok) return coverage;

  const { orders } = sellingOf(parts.orders);
  const selling = new Map<string, number>();
  if (orders !== null) {
    for (const { sellerId, standing, postcode } of sellers) {
      if (postcode === null) continue;
      if (mapStatusOf(standing, paidOrdersOf(orders, sellerId)) !== 'selling') continue;
      selling.set(postcode, (selling.get(postcode) ?? 0) + 1);
    }
  }
  const distances = new Map(
    coverage.value?.postcodes.map(({ postcode, distance: nearest, band: of }) => [
      postcode,
      { nearest, band: of },
    ]),
  );
  const nameOf = (code: string) => settings.councilNames.get(code) ?? code;
  const councils = new Map<string, string>();
  const rows: MapPostcodeListRow[] = [];
  for (const { postcode } of geography.postcodesOf(scope)) {
    const { council: code } = geography.placeOf(postcode);
    if (code !== null) councils.set(code, nameOf(code));
    const distance = distances.get(postcode) ?? null;
    const gmv = sums === null ? null : (sums.get(postcode) ?? 0n);
    if (
      (q === null || postcode.startsWith(q)) &&
      (council === null || code === council) &&
      (band === null || distance?.band === band) &&
      (view !== 'far' || distance?.band === 'far') &&
      (view !== 'sales' || (gmv ?? 0n) > 0n)
    ) {
      rows.push({
        postcode,
        council: code === null ? null : nameOf(code),
        distance,
        selling: orders === null ? null : (selling.get(postcode) ?? 0),
        gmv,
      });
    }
  }
  return ok({
    settings,
    areaName: areas.find(({ code }) => code === scope.area)?.name ?? scope.area!,
    councils: [...councils]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en')),
    money:
      parts.sales === null
        ? null
        : parts.sales.status === 'ok'
          ? { status: 'ok', currency: parts.sales.value.currency }
          : { status: 'error' },
    rows: rows.sort(inOrder(sort, direction)),
  });
}

/** By the sort, then by the postcode, so that a page never repeats or skips a row. */
function inOrder(sort: MapPostcodeSort, direction: SortDirection) {
  const sign = direction === 'asc' ? 1 : -1;
  const compare = <T extends number | bigint | string>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);
  const far = ({ distance }: MapPostcodeListRow) => distance?.nearest ?? Infinity;
  return (a: MapPostcodeListRow, b: MapPostcodeListRow): number => {
    const by =
      sort === 'council'
        ? (a.council ?? '').localeCompare(b.council ?? '', 'en')
        : sort === 'distance'
          ? compare(far(a), far(b))
          : sort === 'gmv'
            ? compare(a.gmv ?? 0n, b.gmv ?? 0n)
            : compare(a.postcode, b.postcode);
    return sign * by || compare(a.postcode, b.postcode);
  };
}
