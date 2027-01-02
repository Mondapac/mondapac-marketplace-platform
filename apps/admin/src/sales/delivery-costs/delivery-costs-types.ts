// The Deliveries tab of Delivery costs: the answer of GET reporting/admin/deliveries (apps/api
// reporting/presentation/deliveries.dto.ts) and the list's own state. One row per paid courier
// seller order, from the figures the report adds up: what the buyer paid and, for who may see it
// (`costs`), what the courier cost and the result.

import type { Money } from '../../orders/types.ts';
import type { OrderCustomer } from '../../orders/types.ts';
import { isMarketDay } from '../../dashboard/kpi-range.ts';
import { isDatePreset, type DatePreset } from '../date-presets.ts';

export const VIEW_PERMISSION = 'ordering.order.view';
/** What the platform pays: the cost columns, the tab Loss and the filters by a cost. */
export const COSTS_PERMISSION = 'shipping.carrier-delivery.view';

export const TABS = [
  'all',
  'loss',
  'cost-over-cap',
  'in-progress',
  'delivered',
  'cancelled',
] as const;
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

/** Asks for the rows without the value: an unknown courier or state, a discount without a reason. */
export const NOT_RECORDED = 'not-recorded';
export const FREE_DELIVERY = ['threshold', 'offer', 'both', NOT_RECORDED] as const;
/** `known` is confirmed or estimate: the deliveries in the amounts of the report. */
export const COST_STATUSES = [
  'known',
  'confirmed',
  'estimate',
  'waiting',
  'unknown',
  'not-counted',
  NOT_RECORDED,
] as const;

export const SORTS = [
  'paid',
  'result',
  'courier-cost',
  'buyer-paid',
  'fleet-price',
  'margin',
] as const;
export type Sort = (typeof SORTS)[number];
/** The sorts that rank by figures needing shipping's key (the API ignores them without it). */
export const COST_SORTS: readonly Sort[] = ['result', 'courier-cost', 'fleet-price', 'margin'];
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

/** The reasons a row has no courier cost and no result, each with its own words. */
export const NO_RESULT_STATUSES = ['waiting', 'not-counted', 'unknown', NOT_RECORDED] as const;

/** Where a courier price comes from, each with its own words. */
export const PRICE_SOURCES = ['invoice', 'fleet', 'booked', 'quote'] as const;

/** The row actions the API names; one it does not know is ignored. */
export const ROW_ACTIONS = ['view-order'] as const;

/** What the platform paid for one delivery. */
export interface DeliveryCosts {
  /** Only `confirmed` and `estimate` have a courier cost and a result. */
  readonly status: string;
  /** The booked courier, else the quoted one. */
  readonly courier: string | null;
  /** The quote at placement and the platform's margin on it; null on an order older than quotes. */
  readonly fleetPrice: Money | null;
  readonly margin: Money | null;
  /** The courier booked instead of the quoted one. */
  readonly fallback: {
    readonly fleet: string;
    readonly price: Money | null;
    readonly absorbed: Money | null;
  } | null;
  readonly fees: Money;
  readonly creditedByMistake: Money;
  /** The price that counts: billed on a confirmed courier invoice, else the estimate. */
  readonly courierPrice: Money | null;
  /** Where that price comes from; absent or null when it is not recorded. */
  readonly priceSource?: string | null;
  /** Adjustments, credits and a replaced courier, as invoiced or charged; negative is money back. */
  readonly otherInvoiceCharges: Money;
  /** The price, the fees and the other charges. Null: not known, never zero. */
  readonly courierCost: Money | null;
  /** Buyer paid less the courier's cost; below zero for a loss. */
  readonly result: Money | null;
  readonly wentOverCap: boolean | null;
}

export interface DeliveryCostRow {
  readonly sellerOrderId: string;
  readonly orderId: string;
  /** Null when ordering did not answer. */
  readonly reference: string | null;
  readonly sellerId: string;
  /** Seller text. */
  readonly storeName: string | null;
  readonly accountId: string | null;
  /** Personal data; null without the customer key or when the lookup failed. */
  readonly customer: OrderCustomer | null;
  readonly paidAt: string;
  readonly deliveryMethod: string;
  readonly state: string | null;
  readonly stage: string;
  /** The fleet quoted at placement; null on an order older than quotes. */
  readonly fleet: string | null;
  /** Before free delivery and refunds. */
  readonly deliveryPrice: Money;
  readonly freeDelivery: Money;
  readonly freeDeliveryReason: string | null;
  readonly refunded: Money;
  /** The delivery price less free delivery and less what refunds gave back for delivery. */
  readonly buyerPaid: Money;
  readonly costOverCap: boolean | null;
  /** Null when `costsAvailable` is false: hidden, never zero. */
  readonly costs: DeliveryCosts | null;
  readonly actions: readonly string[];
}

export interface DeliveryCostCounts {
  readonly all: number;
  /** Null without the costs key. */
  readonly loss: number | null;
  /** Null when it could not be read. */
  readonly costOverCap: number | null;
  readonly inProgress: number;
  readonly delivered: number;
  readonly cancelled: number;
}

export interface DeliveryCostsPage {
  readonly deliveries: readonly DeliveryCostRow[];
  readonly counts: DeliveryCostCounts;
  /** Null on a Previous and next page. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
  readonly searchCapped: boolean;
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
  /** False without the costs key: every `costs` is null. */
  readonly costsAvailable: boolean;
  /** The Market's region codes, for the state filter. */
  readonly states: readonly string[];
  /** Whether the older deliveries are all in the list, and the first day that is complete. */
  readonly history: { readonly finished: boolean; readonly completeFrom: string | null };
}

/** The count a tab shows. */
export const tabCount = (counts: DeliveryCostCounts, tab: Tab): number | null => {
  switch (tab) {
    case 'loss':
      return counts.loss;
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
  (counts.costOverCap ?? 0) > 0 ? 'cost-over-cap' : 'all';

export const FILTER_FIELDS = [
  'deliveryMethod',
  'courier',
  'fleet',
  'state',
  'freeDelivery',
  'costStatus',
  'paid',
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];
/** The filters that would tell a cost by the rows they leave: they need the costs key. */
export const COST_FILTERS: readonly FilterField[] = ['courier', 'costStatus'];

/** Market days, both included; a side that is '' is open. */
export interface DayRange {
  readonly from: string;
  readonly to: string;
}
/** A custom paid range as one filter value (`2026-11-24..2026-12-23`). */
export type PaidDays = `${string}..${string}`;

export const paidDays = ({ from, to }: DayRange): PaidDays | undefined =>
  from === '' && to === '' ? undefined : `${from}..${to}`;

/** The days of a custom range, or null for a preset or anything that is not a range. */
export function daysOf(value: string | undefined): DayRange | null {
  const [from, to, ...rest] = value?.split('..') ?? [];
  if (from === undefined || to === undefined || rest.length > 0) return null;
  if ((from === '' && to === '') || (from !== '' && to !== '' && from > to)) return null;
  return [from, to].every((day) => day === '' || isMarketDay(day)) ? { from, to } : null;
}

/** The conditions of the filter panel; each is one value. */
export interface Filters {
  readonly deliveryMethod?: DeliveryMethod;
  readonly courier?: Fleet | typeof NOT_RECORDED;
  readonly fleet?: Fleet;
  readonly state?: string;
  readonly freeDelivery?: (typeof FREE_DELIVERY)[number];
  readonly costStatus?: (typeof COST_STATUSES)[number];
  readonly paid?: DatePreset | PaidDays;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

const VALUES: Readonly<Record<FilterField, (value: string) => boolean>> = {
  deliveryMethod: (value) => DELIVERY_METHODS.some((known) => known === value),
  courier: (value) => value === NOT_RECORDED || FLEETS.some((known) => known === value),
  fleet: (value) => FLEETS.some((known) => known === value),
  state: (value) => value === NOT_RECORDED || /^[A-Z0-9]{1,3}$/.test(value),
  freeDelivery: (value) => FREE_DELIVERY.some((known) => known === value),
  costStatus: (value) => COST_STATUSES.some((known) => known === value),
  paid: (value) => isDatePreset(value) || daysOf(value) !== null,
};

/** The filters a panel answer, a saved filter or a link holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string | undefined>>): Filters {
  return Object.fromEntries(
    FILTER_FIELDS.flatMap((field) => {
      const value = values[field];
      return value !== undefined && VALUES[field](value) ? [[field, value]] : [];
    }),
  );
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

/** What only the costs key may ask for. The sort is not here: without the key it is not used. */
export const needsCosts = ({ tab, filters }: Pick<Query, 'tab' | 'filters'>): boolean =>
  tab === 'loss' || COST_FILTERS.some((field) => filters[field] !== undefined);
