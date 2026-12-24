// The admin Delivery costs list: the answer of GET ordering/admin/delivery-costs (apps/api
// admin-delivery-cost-list.dto.ts) and the list's own state. One row per paid seller order with a
// courier quote: what the buyer paid, what the fleet quoted, the platform's margin, and (from
// shipping, advisory) what the platform paid beyond the quote.

import type { Money } from '../../orders/types.ts';
import type { OrderCustomer } from '../../orders/types.ts';
import { isDatePreset, type DatePreset } from '../date-presets.ts';

export const VIEW_PERMISSION = 'ordering.order.view';

/** Cost over cap first: those are the rows an admin has to look at. */
export const TABS = ['cost-over-cap', 'in-progress', 'delivered', 'cancelled', 'all'] as const;
export type Tab = (typeof TABS)[number];

export const DELIVERY_METHODS = ['instant', 'same_day', 'scheduled'] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

/** The fleets a quote can name (shipping's codes). A code the panel does not know shows as given. */
export const FLEETS = [
  'mondapac_drive',
  'uber_direct',
  'zoom2u',
  'doordash_drive',
  'auspost',
  'fake_test',
] as const;
export type Fleet = (typeof FLEETS)[number];

export const SORTS = ['paid', 'fleet-price', 'margin'] as const;
export type Sort = (typeof SORTS)[number];
/** The sorts that rank by figures needing shipping's key (the API ignores them without it). */
export const COST_SORTS: readonly Sort[] = ['fleet-price', 'margin'];
export type Direction = 'asc' | 'desc';
/** Every sort starts with the highest or newest first. */
export const defaultDirection = (): Direction => 'desc';

export const STAGES = [
  'awaiting-acceptance',
  'to-prepare',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;

/** The reasons a row has no net, each with its own words. */
export const NO_NET_STATUSES = ['waiting', 'not-counted', 'unknown'] as const;

/** The row actions the API names; one it does not know is ignored. */
export const ROW_ACTIONS = ['view-order'] as const;

export interface DeliveryCostExtra {
  readonly fallbackFleet: string | null;
  readonly bookedPrice: Money | null;
  readonly absorbed: Money | null;
  readonly capMinor: number | null;
  readonly overCap: boolean;
  readonly feesPaid: Money | null;
}

export interface DeliveryCostRow {
  readonly sellerOrderId: string;
  readonly orderId: string;
  readonly reference: string;
  readonly sellerId: string;
  /** Seller text. */
  readonly storeName: string | null;
  readonly accountId: string;
  /** Personal data; null without the customer key or when the lookup failed. */
  readonly customer: OrderCustomer | null;
  readonly paidAt: string;
  readonly deliveryMethod: string;
  readonly stage: string;
  readonly fleet: string;
  /** Null without shipping's key (`costsAvailable` false): hidden, never zero. */
  readonly fleetPrice: Money | null;
  readonly margin: Money | null;
  /** The delivery price less free delivery and less what refunds gave back for delivery. */
  readonly buyerPaid: Money;
  readonly costOverCap: boolean;
  /** Null when `costsAvailable` is false. */
  readonly extra: DeliveryCostExtra | null;
  /** Buyer paid less the courier's cost; null unless `netStatus` is `known`. */
  readonly net: Money | null;
  /** Why there is no net (one of `NO_NET_STATUSES`), or `known`; null when `costsAvailable` is false. */
  readonly netStatus: string | null;
  readonly actions: readonly string[];
}

export interface DeliveryCostCounts {
  readonly all: number;
  readonly costOverCap: number;
  readonly inProgress: number;
  readonly delivered: number;
  readonly cancelled: number;
}

export interface DeliveryCostsPage {
  readonly deliveryCosts: readonly DeliveryCostRow[];
  readonly counts: DeliveryCostCounts;
  /** Null on a Previous and next page. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
  readonly searchCapped: boolean;
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
  /** False when shipping's side could not be read: every `extra` and `net` is null. */
  readonly costsAvailable: boolean;
}

/** The count a tab shows. */
export const tabCount = (counts: DeliveryCostCounts, tab: Tab): number => {
  switch (tab) {
    case 'cost-over-cap':
      return counts.costOverCap;
    case 'in-progress':
      return counts.inProgress;
    case 'delivered':
      return counts.delivered;
    case 'cancelled':
      return counts.cancelled;
    case 'all':
      return counts.all;
  }
};

/** The tab the page opens on: Cost over cap when something is flagged, else All. */
export const startTab = (counts: DeliveryCostCounts): Tab =>
  counts.costOverCap > 0 ? 'cost-over-cap' : 'all';

export const FILTER_FIELDS = ['deliveryMethod', 'fleet', 'paid'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** The conditions of the filter panel; each is one value. */
export interface Filters {
  readonly deliveryMethod?: DeliveryMethod;
  readonly fleet?: Fleet;
  readonly paid?: DatePreset;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

/** The filters a panel answer holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string>>): Filters {
  const next: { deliveryMethod?: DeliveryMethod; fleet?: Fleet; paid?: DatePreset } = {};
  const method = DELIVERY_METHODS.find((value) => value === values['deliveryMethod']);
  if (method !== undefined) next.deliveryMethod = method;
  const fleet = FLEETS.find((value) => value === values['fleet']);
  if (fleet !== undefined) next.fleet = fleet;
  const paid = values['paid'];
  if (isDatePreset(paid)) next.paid = paid;
  return next;
}

export interface Query {
  readonly tab: Tab;
  /** What was typed, trimmed; its length and shape decide what is sent. */
  readonly q: string;
  readonly filters: Filters;
  /** One seller's deliveries, from a link (`?sellerId=`); the panel has no picker for it. */
  readonly sellerId: string | null;
  readonly sort: Sort;
  readonly direction: Direction;
  /** Page numbers: the page from 1. Previous and next ignores it (the cursor stack leads). */
  readonly page: number;
  /** Previous and next: the cursor that opened each page after the first. */
  readonly cursors: readonly string[];
}

export const DEFAULT_QUERY: Query = {
  tab: 'all',
  q: '',
  filters: {},
  sellerId: null,
  sort: 'paid',
  direction: 'desc',
  page: 1,
  cursors: [],
};
