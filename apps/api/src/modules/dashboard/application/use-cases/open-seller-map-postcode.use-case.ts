import { err, ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PeriodRequest, ResolvedPeriod } from '../../../reporting';
import {
  mapStatusOf,
  SELLER_MAP_PAGE_SIZE,
  SELLERS_BUSINESS_DETAILS_VIEW,
  type MapStatus,
} from '../../../sellers';
import type { MapPoint } from '../../domain/seller-map-geography';
import { COUNTRY } from '../../domain/seller-map-places';
import { countScope } from '../../domain/seller-map-totals';
import {
  openMap,
  readSales,
  SELLER_MAP_KEYS,
  sellersRefusal,
  sellingOf,
  type SellerMapDependencies,
  type SellerMapFailure,
  type SellingState,
} from '../seller-map-flow';
import { readReasons, type NotSellingWhy } from '../seller-map-reasons';
import {
  nameLookup,
  paidOrdersOf,
  placeSellers,
  type MapFigures,
  type SellerMapTotals,
} from './view-seller-map-totals.use-case';

export interface OpenMapPostcodeInput {
  readonly period: PeriodRequest;
  /** Capital letters and digits, no space; or the seller whose postcode is opened. */
  readonly at: { readonly postcode: string } | { readonly sellerId: string };
  readonly activityId: string | null;
  /** From 1. */
  readonly page: number;
}

export interface MapSellerRow {
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly status: MapStatus;
  /** Waiting since its submission; approved or suspended since the latest change of access. */
  readonly since: Temporal.Instant;
  readonly mainActivityId: string | null;
  /** Paid orders in the period; null when they are not known (`selling` says why). */
  readonly orders: number | null;
  /** Of a seller that is not selling; null for the others and when it could not be read. */
  readonly why: NotSellingWhy | null;
}

export interface MapGroupName {
  readonly code: string;
  readonly name: string | null;
}

export interface OpenedMapPostcode {
  readonly postcode: string;
  readonly period: ResolvedPeriod;
  /** False: no circle (a PO box), or no such postcode. */
  readonly hasShape: boolean;
  readonly centre: MapPoint | null;
  readonly region: MapGroupName | null;
  readonly area: MapGroupName | null;
  readonly council: MapGroupName | null;
  readonly selling: SellingState;
  readonly money: SellerMapTotals['money'];
  /** The counts follow the activity filter; the money is of every seller of the postcode. */
  readonly total: MapFigures;
  /** Approved, waiting, suspended, then by name. */
  readonly sellers: readonly MapSellerRow[];
  readonly page: number;
  readonly pageSize: number;
  /** False: the reasons of the not selling sellers of this page could not be read. */
  readonly reasonsRead: boolean;
  /** How many sellers all pages have. */
  readonly sellerCount: number;
}

/**
 * `dashboard.open-seller-map-postcode` (seller map PR 2, ADR-0074 decision 7): one postcode with the
 * names of its sellers. Rule: the keys of the page and `sellers.business-details.view`. `sellers`
 * writes the audit row in the unit that reads the names, and without it gives none. Orders and money
 * need their own keys, as in the totals; with all of them the money of a postcode with one shop is
 * that shop's, which is why both keys are asked (decision 7).
 */
export class OpenMapPostcode extends UseCase<
  OpenMapPostcodeInput,
  OpenedMapPostcode,
  SellerMapFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.open-seller-map-postcode',
    rule: { kind: 'permissions', allOf: [...SELLER_MAP_KEYS, SELLERS_BUSINESS_DETAILS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { period: request, at, activityId, page }: OpenMapPostcodeInput,
  ): Promise<Result<OpenedMapPostcode, SellerMapFailure>> {
    const opened = await openMap(this.deps, context, request);
    if (!opened.ok) return opened;
    const { viewer, map, period } = opened.value;
    let postcode: string;
    if ('postcode' in at) postcode = at.postcode;
    else {
      const all = await this.deps.sellers.sellerMapSellers(context, { activityId: null });
      if (!all.ok) return err(sellersRefusal(all.error));
      const seller = all.value.sellers.find(({ sellerId }) => sellerId === at.sellerId);
      // One answer for no postcode, a seller the map does not hold and one that does not exist.
      if (seller === undefined || seller.postcode === null) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'sellerId', code: 'not-on-map' }],
        });
      }
      postcode = seller.postcode;
    }
    // The sales first: names are read, and audited, only for an answer that then goes out.
    const parts = await readSales(this.deps, context, viewer, request);
    const read = await this.deps.sellers.openSellerMapPostcode(context, {
      postcode,
      activityId,
      page,
    });
    if (!read.ok) return err(sellersRefusal(read.error));

    const { geography, settings } = map;
    const { state, orders } = sellingOf(parts.orders);
    const placed = placeSellers(geography, read.value.sellers, orders);
    const place = geography.placeOf(postcode);
    const names = nameLookup(settings, read.value.areas);
    const named = (kind: 'region' | 'area' | 'council'): MapGroupName | null => {
      const code = place[kind];
      return code === null ? null : { code, name: names(kind, code) };
    };
    const { sales } = parts;
    const statusOf = (row: (typeof read.value.rows)[number]): MapStatus =>
      mapStatusOf(row.standing, paidOrdersOf(orders, row.sellerId));
    const notSelling = read.value.rows.filter((row) => statusOf(row) === 'not-selling');
    const reasons = await readReasons(this.deps, context, viewer, notSelling);
    return ok({
      postcode,
      period,
      hasShape: place.hasShape,
      centre: geography.centreOf(postcode),
      region: named('region'),
      area: named('area'),
      council: named('council'),
      selling: state,
      money:
        sales === null
          ? null
          : sales.status === 'ok'
            ? { status: 'ok', currency: sales.value.currency }
            : { status: 'error' },
      total: {
        counts: countScope(placed, COUNTRY, geography.levels, orders).total,
        money:
          sales?.status === 'ok'
            ? {
                status: 'shown',
                amount: placed.reduce(
                  (sum, { sellerId }) =>
                    sum + (sales.value.highlight.get(sellerId)?.goodsAmount ?? 0n),
                  0n,
                ),
              }
            : null,
      },
      sellers: read.value.rows.map((row) => ({
        sellerId: row.sellerId,
        storeName: row.storeName,
        status: statusOf(row),
        since: row.since,
        mainActivityId: row.mainActivityId,
        orders: paidOrdersOf(orders, row.sellerId),
        why: reasons.status === 'ok' ? (reasons.value.why.get(row.sellerId) ?? null) : null,
      })),
      reasonsRead: reasons.status === 'ok',
      page,
      pageSize: SELLER_MAP_PAGE_SIZE,
      sellerCount: read.value.sellers.filter(({ inActivity }) => inActivity).length,
    });
  }
}
