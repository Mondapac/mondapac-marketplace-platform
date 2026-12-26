// The answers of the seller map (dashboard module, ADR-0074) as the page reads them.

import type { KpiMoney } from '../dashboard/kpi-types.ts';
import type { MapReason } from '../sellers/seller-map-filters.ts';

export const MAP_TOTALS_PATH = 'dashboard/admin/seller-map/totals';
export const MAP_POSTCODE_PATH = 'dashboard/admin/seller-map/postcode';

/** Everything of one postcode: names, circles, the search. */
export const BUSINESS_DETAILS_PERMISSION = 'sellers.business-details.view';

/** [longitude, latitude]. */
export type LngLat = readonly [number, number];
/** West, south, east, north. */
export type Box = readonly [number, number, number, number];

export interface Counts {
  readonly approved: number;
  /** Null unless `selling` of the answer is `known`. */
  readonly selling: number | null;
  readonly notSelling: number | null;
  readonly waiting: number;
  readonly suspended: number;
  readonly orders: number | null;
  /** Null below ten approved sellers. */
  readonly sellingRateBp: number | null;
}

export interface Figures {
  readonly counts: Counts;
  readonly money: { readonly status: string; readonly gmvWithTax: KpiMoney | null } | null;
}

export interface MapRow extends Figures {
  readonly kind: 'region' | 'area' | 'council' | 'outside';
  readonly code: string | null;
  readonly name: string | null;
  readonly centre: LngLat | null;
}

export interface PostcodeRow extends Figures {
  readonly postcode: string;
  readonly centre: LngLat | null;
}

/** Why Selling is or is not known; unless `known` an approved seller is only "Approved". */
export type SellingState = 'known' | 'before-first-order' | 'error' | 'hidden';

export interface Reasons {
  readonly status: 'ok' | 'error';
  readonly noProduct: number | null;
  readonly noOrder: number | null;
  readonly paused: number | null;
  readonly recent: number | null;
  readonly unknown: number | null;
}

export interface MapTotals {
  readonly settings: {
    readonly countryName: string;
    readonly regionLabel: string | null;
    readonly councilLabel: string | null;
    readonly postcodeLabel: string;
    readonly mapboxEnabled: boolean;
  };
  readonly scope: {
    readonly level: 'country' | 'region' | 'area';
    readonly region: string | null;
    readonly area: string | null;
    readonly name: string;
    readonly box: Box | null;
  };
  readonly selling: SellingState;
  readonly total: Figures;
  readonly rowKind: 'region' | 'area' | 'council' | null;
  readonly rows: readonly MapRow[];
  readonly withoutCircle: number;
  readonly postcodesWithSeller: number;
  readonly postcodesInScope: number;
  readonly postcodes: readonly PostcodeRow[] | null;
  readonly whyNotSelling: Reasons | null;
}

export type SellerStatus = 'selling' | 'not-selling' | 'approved' | 'waiting' | 'suspended';

export interface PostcodeSeller {
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly status: SellerStatus;
  readonly since: string;
  readonly mainActivityId: string | null;
  readonly orders: number | null;
  readonly reason: MapReason | null;
  readonly pausedUntil: string | null;
  readonly pausedZone: string | null;
}

interface PlaceName {
  readonly code: string;
  readonly name: string | null;
}

export interface OpenedPostcode {
  readonly postcode: string;
  readonly hasShape: boolean;
  readonly centre: LngLat | null;
  readonly region: PlaceName | null;
  readonly area: PlaceName | null;
  readonly council: PlaceName | null;
  readonly selling: SellingState;
  /** Whether the sales could be read; null without their key. */
  readonly money: { readonly status: string } | null;
  readonly total: Figures;
  readonly sellers: readonly PostcodeSeller[];
  readonly reasonsRead: boolean;
  readonly page: number;
  readonly pageSize: number;
  readonly sellerCount: number;
}

/** How many sellers a figure stands for, whatever their status. */
export const sellersOf = ({ approved, waiting, suspended }: Counts): number =>
  approved + waiting + suspended;
