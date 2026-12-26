import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PeriodRequest, ResolvedPeriod, SellerSalesAnswer } from '../../../reporting';
import { mapStatusOf, type SellerMapSeller } from '../../../sellers';
import type { MapBox, MapGeography, MapPoint } from '../../domain/seller-map-geography';
import {
  moneyOfScope,
  type MoneyFigure,
  type MoneyOfScope,
  type SellerMoney,
} from '../../domain/seller-map-money';
import {
  groupKey,
  isInScope,
  levelOf,
  NOT_ON_MAP,
  NOWHERE,
  OUTSIDE,
  rowKindOf,
  type MapLevel,
  type MapRowKind,
  type MapScope,
  type PlacedSeller,
} from '../../domain/seller-map-places';
import {
  countPostcodes,
  countScope,
  type OrdersBySeller,
  type SellerCounts,
} from '../../domain/seller-map-totals';
import { countReasons, type ReasonCounts } from '../../domain/seller-map-reasons';
import type { SellerMapMarket, SellerMapSettings } from '../ports/seller-map-source';
import {
  openMap,
  readSales,
  SELLER_MAP_KEYS,
  sellersRefusal,
  sellingOf,
  type MapPart,
  type MapViewer,
  type SellerMapDependencies,
  type SellerMapFailure,
  type SellingState,
} from '../seller-map-flow';
import { readReasons } from '../seller-map-reasons';

export type { SellerMapFailure } from '../seller-map-flow';

export interface SellerMapTotalsInput {
  readonly period: PeriodRequest;
  readonly scope: MapScope;
  /** Counts only the sellers that carry this business activity; null: all. Money never follows it. */
  readonly activityId: string | null;
}

/** Counts, and the money when the viewer has its key and it could be read. */
export interface MapFigures {
  readonly counts: SellerCounts;
  readonly money: MoneyFigure | null;
}

export interface MapRow extends MapFigures {
  /** `outside`: sellers with a circle outside every service area (or council). */
  readonly kind: MapRowKind | 'outside';
  /** Null for `outside`. */
  readonly code: string | null;
  readonly name: string | null;
  readonly centre: MapPoint | null;
}

export interface MapPostcodeRow extends MapFigures {
  readonly postcode: string;
  readonly centre: MapPoint | null;
  /** The name of its council; null while it is not known. */
  readonly council: string | null;
}

export interface SellerMapTotals {
  readonly settings: SellerMapSettings;
  readonly period: ResolvedPeriod;
  readonly level: MapLevel;
  readonly scope: MapScope;
  readonly scopeName: string;
  /** Around the points of the scope's postcodes, with or without a seller. */
  readonly box: MapBox | null;
  readonly selling: SellingState;
  /** Null without the money key; `error`: the sales could not be read. */
  readonly money:
    { readonly status: 'ok'; readonly currency: string } | { readonly status: 'error' } | null;
  readonly total: MapFigures;
  /** What the rows are; null: an area without councils to show, whose rows are then empty. */
  readonly rowKind: MapRowKind | null;
  readonly rows: readonly MapRow[];
  /** The remainder: `total` is the rows plus this one (while there are rows). */
  readonly notOnMap: MapFigures;
  /** The money of every row merged for having too few sellers, in one sum; null when none is. */
  readonly otherAreas: bigint | null;
  readonly withoutCircle: number;
  readonly postcodesWithSeller: number;
  readonly postcodesInScope: number;
  /**
   * The circles by postcode: of an area all, above it only those outside every area. Null without
   * `sellers.business-details.view`.
   */
  readonly postcodes: readonly MapPostcodeRow[] | null;
  /**
   * Every postcode with a shape of a service area, with or without a seller: what the Sales view
   * colours. Null above an area and wherever `postcodes` is null.
   */
  readonly areaPostcodes: readonly string[] | null;
  /**
   * Why the `notSelling` of `total` are not selling, each counted once. Null unless `selling` is
   * `known`; `error`: the offers or the store breaks could not be read.
   */
  readonly whyNotSelling: MapPart<ReasonCounts>;
}

/**
 * `dashboard.view-seller-map-totals` (seller map PR 2, ADR-0074): how many sellers a level of the map
 * has, by status, and what they sold. `sellers` says who is where, `reporting` what each sold, and
 * the sums are made here, so that no single seller's place or sales leaves the API unless the viewer
 * holds the key for it (decision 7): the server leaves out what the session may not see.
 *
 * Rule: both keys of {@link SELLER_MAP_KEYS}. Orders, money and postcodes each need one more, and are
 * null without it. A read of the orders, the sales or the reasons that fails leaves the counts standing.
 */
export class ViewSellerMapTotals extends UseCase<
  SellerMapTotalsInput,
  SellerMapTotals,
  SellerMapFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.view-seller-map-totals',
    rule: { kind: 'permissions', allOf: SELLER_MAP_KEYS },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { period: request, scope, activityId }: SellerMapTotalsInput,
  ): Promise<Result<SellerMapTotals, SellerMapFailure>> {
    const opened = await openMap(this.deps, context, request);
    if (!opened.ok) return opened;
    const { viewer, map, period } = opened.value;
    const { geography, settings } = map;
    if (!geography.has(scope)) {
      const path = scope.area === null ? 'region' : 'area';
      return err({ code: 'validation.failed', fields: [{ path, code: 'unknown' }] });
    }
    const [read, parts] = await Promise.all([
      this.deps.sellers.sellerMapSellers(context, { activityId }),
      readSales(this.deps, context, viewer, request),
    ]);
    if (!read.ok) return err(sellersRefusal(read.error));

    const { state, orders } = sellingOf(parts.orders);
    const placed = placeSellers(geography, read.value.sellers, orders);
    const { levels } = geography;
    const kind = rowKindOf(scope, levels);
    const counted = countScope(placed, scope, levels, orders);
    const money = moneyFor(parts.sales, placed, scope, geography, viewer);
    const why =
      state === 'known'
        ? await readReasons(
            this.deps,
            context,
            viewer,
            read.value.sellers.filter(({ standing, inActivity }, at) => {
              const place = placed[at]!;
              return (
                standing === 'approved' && inActivity && !place.selling && isInScope(place, scope)
              );
            }),
          )
        : null;
    const names = nameLookup(settings, read.value.areas);
    const figuresOf = (group: string): MapFigures => ({
      counts: counted.groups.get(group) ?? counted.none,
      money: money === null ? null : (money.groups.get(group) ?? money.noMoney),
    });
    const listed = geography.groupsOf(scope);
    // A group with sellers always has its row, or the rows would not add up to the total.
    const unlisted = kind === null ? [] : codesWithSellers(placed, scope, kind, listed);
    const rows = [...listed, ...unlisted.map((code) => ({ code, centre: null }))].map(
      ({ code, centre }): MapRow => ({
        kind: kind!,
        code,
        name: names(kind!, code),
        centre,
        ...figuresOf(groupKey(code)),
      }),
    );
    if (kind === 'area' || kind === 'council') {
      rows.push({ kind: 'outside', code: null, name: null, centre: null, ...figuresOf(OUTSIDE) });
    }
    return ok({
      settings,
      period,
      level: levelOf(scope),
      scope,
      scopeName:
        scope.area !== null
          ? (names('area', scope.area) ?? scope.area)
          : scope.region !== null
            ? (names('region', scope.region) ?? scope.region)
            : settings.countryName,
      box: geography.boxOf(scope),
      selling: state,
      money:
        parts.sales === null
          ? null
          : parts.sales.status === 'ok'
            ? { status: 'ok', currency: parts.sales.value.currency }
            : { status: 'error' },
      total: { counts: counted.total, money: money?.total ?? null },
      rowKind: kind,
      rows,
      notOnMap: figuresOf(NOT_ON_MAP),
      otherAreas: money?.otherAreas ?? null,
      withoutCircle: counted.withoutCircle,
      postcodesWithSeller: counted.postcodesWithSeller,
      postcodesInScope: geography.postcodeCount(scope),
      postcodes: viewer.postcodes ? postcodeRows(placed, scope, map, orders, parts.sales) : null,
      areaPostcodes:
        viewer.postcodes && scope.area !== null
          ? geography.postcodesOf(scope).map(({ postcode }) => postcode)
          : null,
      whyNotSelling:
        why?.status === 'ok'
          ? {
              status: 'ok',
              value: countReasons(
                [...why.value.why.values()].map(({ reason }) => reason),
                why.value.offersKnown,
              ),
            }
          : why,
    });
  }
}

/** Paid orders in the period; null when they are not known. */
export const paidOrdersOf = (orders: OrdersBySeller, sellerId: string): number | null =>
  orders === null ? null : (orders.get(sellerId) ?? 0);

export function placeSellers(
  geography: MapGeography,
  sellers: readonly SellerMapSeller[],
  orders: OrdersBySeller,
): readonly PlacedSeller[] {
  return sellers.map(({ sellerId, standing, postcode, inActivity }) => ({
    ...geography.placeOf(postcode),
    sellerId,
    standing,
    selling: mapStatusOf(standing, paidOrdersOf(orders, sellerId)) === 'selling',
    postcode,
    counted: inActivity,
  }));
}

/**
 * The money of the scope under the small-group rule. Every seller of the period is in it, whatever
 * the activity filter; one that is no longer on the map (its account was closed) is in the country's
 * remainder, so the country's money is the GMV of the Sales page.
 */
function moneyFor(
  part: MapPart<SellerSalesAnswer>,
  placed: readonly PlacedSeller[],
  scope: MapScope,
  geography: MapGeography,
  viewer: MapViewer,
): MoneyOfScope | null {
  if (part === null || part.status === 'error') return null;
  const sales = part.value.highlight;
  const known = new Set(placed.map(({ sellerId }) => sellerId));
  const sellers: SellerMoney[] = placed.map((seller) => {
    const { goodsAmount: amount, sold } = sales.get(seller.sellerId) ?? NO_SALES;
    return {
      place: seller,
      amount,
      sold,
      selling: mapStatusOf(seller.standing, sold ? 1 : 0) === 'selling',
    };
  });
  for (const [sellerId, { goodsAmount: amount, sold }] of sales) {
    if (!known.has(sellerId)) sellers.push({ place: NOWHERE, amount, sold, selling: false });
  }
  return moneyOfScope(sellers, scope, geography.levels, {
    everyAmount: viewer.postcodes,
    mayKnowWhoSells: viewer.orders,
  });
}

const NO_SALES = { goodsAmount: 0n, sold: false } as const;

function codesWithSellers(
  placed: readonly PlacedSeller[],
  scope: MapScope,
  kind: MapRowKind,
  listed: readonly { readonly code: string }[],
): readonly string[] {
  const known = new Set(listed.map(({ code }) => code));
  const found = new Set<string>();
  for (const seller of placed) {
    const code = seller[kind];
    if (code !== null && isInScope(seller, scope) && !known.has(code)) found.add(code);
  }
  return [...found].sort();
}

function postcodeRows(
  placed: readonly PlacedSeller[],
  scope: MapScope,
  { geography, settings }: SellerMapMarket,
  orders: OrdersBySeller,
  sales: MapPart<SellerSalesAnswer>,
): readonly MapPostcodeRow[] {
  const amounts = new Map<string, bigint>();
  if (sales?.status === 'ok') {
    for (const { sellerId, postcode } of placed) {
      const amount = sales.value.highlight.get(sellerId)?.goodsAmount ?? 0n;
      if (postcode !== null) amounts.set(postcode, (amounts.get(postcode) ?? 0n) + amount);
    }
  }
  return [...countPostcodes(placed, scope, orders)]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([postcode, counts]) => ({
      postcode,
      centre: geography.centreOf(postcode),
      council: councilNameOf({ geography, settings }, postcode),
      counts,
      money:
        sales?.status === 'ok' ? { status: 'shown', amount: amounts.get(postcode) ?? 0n } : null,
    }));
}

export function councilNameOf(
  { geography, settings }: SellerMapMarket,
  postcode: string,
): string | null {
  const { council } = geography.placeOf(postcode);
  return council === null ? null : (settings.councilNames.get(council) ?? council);
}

/** The name of a group, or null when nobody named it. */
export function nameLookup(
  settings: SellerMapSettings,
  areas: readonly { readonly code: string; readonly name: string }[],
): (kind: MapRowKind, code: string) => string | null {
  const areaNames = new Map(areas.map(({ code, name }) => [code, name]));
  const byKind = {
    region: settings.regionNames,
    area: areaNames,
    council: settings.councilNames,
  };
  return (kind, code) => byKind[kind].get(code) ?? null;
}
