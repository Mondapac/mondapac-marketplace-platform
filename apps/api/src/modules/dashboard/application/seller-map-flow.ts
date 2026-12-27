import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor, type AccessDenied } from '../../../platform/authz';
import { CATALOG_PRODUCT_VIEW, type CatalogSellerOffersFacade } from '../../catalog';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../commission-payouts';
import { SELLER_ACCESS_VIEW } from '../../identity';
import { ORDERING_ORDER_VIEW } from '../../ordering';
import type {
  PeriodRequest,
  ReportingKpiFacade,
  ResolvedPeriod,
  SellerOrdersAnswer,
  SellerSalesAnswer,
} from '../../reporting';
import {
  SELLERS_BUSINESS_DETAILS_VIEW,
  SELLERS_SELLER_VIEW,
  type SellersFacade,
} from '../../sellers';
import type { OrdersBySeller } from '../domain/seller-map-totals';
import { section, type KpiSection } from './kpi-section';
import type { SellerMapMarket, SellerMapSource } from './ports/seller-map-source';
import type { StreetMapSource } from './ports/street-map-source';
import type { ViewerPermissions } from './ports/viewer-permissions';

/** The two keys of the page and its totals (ADR-0074 decision 7). */
export const SELLER_MAP_KEYS = [SELLERS_SELLER_VIEW.key, SELLER_ACCESS_VIEW.key] as const;

/** How long the orders or the sales may take before that part of the answer is `error`. */
export const SELLER_MAP_TIMEOUT_MS = 3_000;

export interface SellerMapDependencies {
  readonly viewer: ViewerPermissions;
  readonly source: SellerMapSource;
  readonly streetMap: StreetMapSource;
  readonly sellers: Pick<
    SellersFacade,
    | 'sellerMapSellers'
    | 'openSellerMapPostcode'
    | 'mapSellerList'
    | 'mapSellerExport'
    | 'storeBreaksOf'
  >;
  readonly catalog: Pick<CatalogSellerOffersFacade, 'activeOfferCounts'>;
  readonly reporting: Pick<
    ReportingKpiFacade,
    'resolvePeriod' | 'marketplaceSellerOrders' | 'marketplaceSellerSales'
  >;
  readonly clock: Pick<Clock, 'now'>;
  readonly timeoutMs: number;
}

export type SellerMapFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The Market has no seller map. */
  | { readonly code: 'seller-map.not-available' };

/** What the viewer may see beyond the counts of the page. */
export interface MapViewer {
  /** Selling, Not selling and order counts. */
  readonly orders: boolean;
  readonly money: boolean;
  /** Anything of one postcode: names, circles, its money. */
  readonly postcodes: boolean;
  /** What a seller has on sale: "No product on sale" (`catalog` asks the key again). */
  readonly products: boolean;
}

export interface MapRequest {
  readonly viewer: MapViewer;
  readonly map: SellerMapMarket;
  readonly period: ResolvedPeriod;
}

/** Who asks, which Market's map, which days. Nothing of a seller is read before all three hold. */
export async function openMap(
  deps: SellerMapDependencies,
  context: CallContext,
  period: PeriodRequest,
): Promise<Result<MapRequest, SellerMapFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const described = await deps.viewer.describe(context);
  if (!described.ok) return described;
  const keys = new Set(described.value.permissionKeys);
  const resolved = deps.reporting.resolvePeriod(context, period);
  if (!resolved.ok) return resolved;
  const map = await deps.source.of(context.market);
  if (map === null) return err({ code: 'seller-map.not-available' });
  return ok({
    viewer: {
      orders: keys.has(ORDERING_ORDER_VIEW.key),
      money: keys.has(COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key),
      postcodes: keys.has(SELLERS_BUSINESS_DETAILS_VIEW.key),
      products: keys.has(CATALOG_PRODUCT_VIEW.key),
    },
    map,
    period: resolved.value,
  });
}

/** A part that needs a key of its own: null without the key, `error` when its read failed. */
export type MapPart<T> = KpiSection<T> | null;

/** The paid orders of each seller in the period; null without their key. */
export async function readOrders(
  deps: SellerMapDependencies,
  context: CallContext,
  viewer: MapViewer,
  period: PeriodRequest,
): Promise<MapPart<SellerOrdersAnswer>> {
  if (!viewer.orders) return null;
  return section('seller-map-orders', deps.timeoutMs, () =>
    deps.reporting.marketplaceSellerOrders(context, { period }),
  );
}

/** Each part under its own key, side by side; the owner checks the key again. */
export async function readSales(
  deps: SellerMapDependencies,
  context: CallContext,
  viewer: MapViewer,
  period: PeriodRequest,
): Promise<{ orders: MapPart<SellerOrdersAnswer>; sales: MapPart<SellerSalesAnswer> }> {
  const { reporting, timeoutMs } = deps;
  const [orders, sales] = await Promise.all([
    readOrders(deps, context, viewer, period),
    viewer.money
      ? section('seller-map-sales', timeoutMs, () =>
          reporting.marketplaceSellerSales(context, { period }),
        )
      : null,
  ]);
  return { orders, sales };
}

/**
 * How Selling is known. `before-first-order`: the Market has never had a paid order, so nobody is
 * called "not selling"; `error`: the read failed and nothing is guessed; `hidden`: no key.
 */
export type SellingState = 'known' | 'before-first-order' | 'error' | 'hidden';

export function sellingOf(part: MapPart<SellerOrdersAnswer>): {
  readonly state: SellingState;
  readonly orders: OrdersBySeller;
} {
  if (part === null) return { state: 'hidden', orders: null };
  if (part.status === 'error') return { state: 'error', orders: null };
  const { ordersPaid, marketHasSold } = part.value.highlight;
  return marketHasSold
    ? { state: 'known', orders: ordersPaid }
    : { state: 'before-first-order', orders: null };
}

/** What `sellers` refused, as this module answers it. */
export function sellersRefusal(
  error: SellerMapFailure | { readonly code: 'sellers.unavailable' },
): SellerMapFailure {
  return error.code === 'sellers.unavailable' ? { code: 'access.unavailable' } : error;
}
