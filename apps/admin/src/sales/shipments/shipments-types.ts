// The admin Shipments list: the answer of GET ordering/admin/shipments (apps/api
// admin-shipment-list.dto.ts) and the list's own state. One row per seller order of a paid order.

import type { OrderCustomer, Money } from '../../orders/types.ts';
import type { DeliveryDelay } from '../../shared/delivery-delay.ts';
import { isDatePreset, type DatePreset } from '../date-presets.ts';
import type { SearchScope } from './shipments-search.ts';

export const VIEW_PERMISSION = 'ordering.order.view';

export const STAGES = [
  'awaiting-acceptance',
  'to-prepare',
  'ready',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;
export type Stage = (typeof STAGES)[number];

/**
 * The tabs (Fulfilment phase 5): the delivery of the parts that have or need a courier, by fleet
 * stage, in the order of the work: Waiting for courier (ready, none booked), Problems, Courier
 * booked (not picked up), On the way, Delivered, then All. A pickup is not here (the Pickups page).
 * The ids carry the `courier-` prefix so that a saved filter of the old stage tabs (which moved to
 * the Orders list: `delivered`, `ready`, ...) is never mistaken for one of these.
 */
export const TABS = [
  'courier-waiting',
  'courier-problems',
  'courier-booked',
  'courier-on-the-way',
  'courier-delivered',
  'all',
] as const;
export type CourierTabId = (typeof TABS)[number];

/**
 * The tabs of the Pickups list (Fulfilment phase 5): the pickup parts by where the handover
 * stands. Their ids carry the `pickup-` prefix, so a tab id names its list on its own.
 */
export const PICKUP_TABS = [
  'pickup-waiting',
  'pickup-collected',
  'pickup-uncollected',
  'pickup-all',
] as const;
export type PickupTab = (typeof PICKUP_TABS)[number];

/** A tab of either list; its id names the list (`scopeOfTab`). */
export type Tab = CourierTabId | PickupTab;

/** The two lists that share this page's machinery: Shipments (courier) and Pickups. */
export type Scope = 'courier' | 'pickups';
export const SCOPES: readonly Scope[] = ['courier', 'pickups'];

export const isPickupTab = (tab: string): tab is PickupTab =>
  (PICKUP_TABS as readonly string[]).includes(tab);
export const scopeOfTab = (tab: Tab): Scope => (isPickupTab(tab) ? 'pickups' : 'courier');

/** The tabs of a list, in the order shown, and the one a link or a reset opens. */
export const tabsOf = (scope: Scope): readonly Tab[] => (scope === 'pickups' ? PICKUP_TABS : TABS);
export const defaultTabOf = (scope: Scope): Tab => (scope === 'pickups' ? 'pickup-all' : 'all');

/** The API's `courier` value of a courier tab. */
export const courierOfTab = (tab: CourierTabId): string =>
  tab === 'all' ? 'all' : tab.slice('courier-'.length);

/** The API's `pickup` value of a pickup tab. */
export const pickupOfTab = (tab: PickupTab): string => tab.slice('pickup-'.length);

export const ATTENTIONS = [
  'any',
  'no-carrier',
  'carrier-unknown',
  'cancel-unknown',
  'carrier-exception',
  'carrier-cancelled',
] as const;
export type Attention = (typeof ATTENTIONS)[number];
export const DELIVERY_ATTENTIONS = [
  'no-carrier',
  'carrier-unknown',
  'cancel-unknown',
  'carrier-exception',
  'carrier-cancelled',
] as const;

/** Who cancelled a seller order before it shipped (the API's `cancelKind`). */
export const CANCEL_KINDS = [
  'admin',
  'seller-rejected',
  'customer',
  'expired',
  'not-ready',
  'uncollected',
] as const;
export type CancelKind = (typeof CANCEL_KINDS)[number];

/** The seller's reasons for a reject (the API's `rejectReason`). */
export const REJECT_REASONS = ['unavailable', 'closed', 'over-capacity', 'other'] as const;

export const DELIVERY_METHODS = ['pickup', 'instant', 'same_day', 'scheduled'] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

export const SORTS = ['paid', 'accept-by', 'ready', 'shipped', 'delivered', 'total'] as const;
export type Sort = (typeof SORTS)[number];
export type Direction = 'asc' | 'desc';
/** Times start newest first, and so does the total (highest first). */
export const defaultDirection = (): Direction => 'desc';

/** The row actions the API names; one it does not know is ignored. */
export const ROW_ACTIONS = ['view-order', 'copy-tracking-reference'] as const;
export type RowAction = (typeof ROW_ACTIONS)[number];

export const CARRIER_PROGRESS = [
  'booked',
  'picked-up',
  'delivered',
  'exception',
  'cancelled',
] as const;

/** What the carrier booking reports (advisory; it can differ from the stage for a short time). */
export interface CarrierProgress {
  /** A value this panel does not know is shown as Unknown. */
  readonly progress: string;
  /** The carrier's own code, seller or carrier text. */
  readonly carrierStatus: string | null;
  readonly updatedAt: string;
  readonly proofOfDelivery: boolean;
  /** Set while the courier is late; null (or absent, an older API) otherwise. */
  readonly delay?: DeliveryDelay | null;
  /** Seller text. */
  readonly fleet: string;
}

export interface ShipmentRow {
  readonly sellerOrderId: string;
  readonly orderId: string;
  /** The seller order's reference (`MP-7K3D-9QXA-2`). */
  readonly reference: string;
  readonly sellerId: string;
  /** Seller text. */
  readonly storeName: string | null;
  readonly accountId: string;
  /** Personal data; null without the customer key or when the lookup failed. */
  readonly customer: OrderCustomer | null;
  readonly paidAt: string;
  readonly deliveryMethod: string;
  readonly deliveryWindow: { readonly start: string; readonly end: string } | null;
  readonly stage: string;
  readonly fulfilment: string;
  /** When the seller accepted it; null while it waits for the seller. */
  readonly acceptedAt: string | null;
  /** The seller's deadline to accept or reject; null where the step is off. */
  readonly acceptBy: string | null;
  readonly readyAt: string | null;
  /**
   * A ready pickup's "cancelled if not collected by": null when no automatic cancel applies (an
   * older order, refunds off, not a ready pickup) or the rule could not be read.
   */
  readonly collectBy: string | null;
  readonly cancelledAt: string | null;
  /** A code this panel does not know is shown as Cancelled only. */
  readonly cancelKind: string | null;
  readonly rejectReason: string | null;
  readonly shippedAt: string | null;
  readonly deliveredAt: string | null;
  /** Seller text. */
  readonly carrier: string | null;
  /** Seller text. */
  readonly trackingRef: string | null;
  readonly fleet: string | null;
  readonly deliveryAttention: string | null;
  /** The platform's fallback fleet cost passed the cap and the part is still open (not a courier problem). */
  readonly costOverCap: boolean;
  /** Null when the order has no carrier booking. */
  readonly carrierProgress: CarrierProgress | null;
  readonly shipping: Money;
  readonly total: Money;
  readonly refunded: Money;
  readonly actions: readonly string[];
}

export interface ShipmentCounts {
  readonly awaitingAcceptance: number;
  readonly toPrepare: number;
  readonly ready: number;
  /** The ready pickups: part of Ready, not a stage of its own. */
  readonly pickupWaiting: number;
  readonly shipped: number;
  readonly delivered: number;
  readonly cancelled: number;
  readonly refunded: number;
  readonly attention: number;
  /** Open seller orders flagged Cost over cap (not a courier problem). */
  readonly costOverCap: number;
  /** The courier tabs: parts that have or need a courier, each in one tab (`all` is all of them). */
  readonly courier: Readonly<
    Record<'waiting' | 'problems' | 'booked' | 'on-the-way' | 'delivered' | 'all', number>
  >;
  /** The pickup tabs: pickup parts only; `all` is every pickup part. */
  readonly pickup: Readonly<Record<'waiting' | 'collected' | 'uncollected' | 'all', number>>;
}

export interface ShipmentsPage {
  readonly shipments: readonly ShipmentRow[];
  readonly counts: ShipmentCounts;
  /** False when the carrier progress of this page could not be loaded: every row's is unknown. */
  readonly carrierProgressAvailable: boolean;
  /** Null on a Previous and next page. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
  readonly searchCapped: boolean;
  readonly searchScope: 'customers-and-stores' | 'stores' | null;
}

/** The count a tab shows: courier parts only, each in one tab; All is every courier part. */
export const tabCount = (counts: ShipmentCounts, tab: Tab): number =>
  isPickupTab(tab)
    ? counts.pickup[pickupOfTab(tab) as keyof ShipmentCounts['pickup']]
    : counts.courier[courierOfTab(tab) as keyof ShipmentCounts['courier']];

/**
 * The tab a list opens on: the first of its tabs with something to do, in order; All when none.
 * On Pickups that is Waiting for collection or, with nothing waiting, All (the other two tabs are
 * history, not work).
 */
export function startTab(counts: ShipmentCounts, scope: Scope = 'courier'): Tab {
  const work = scope === 'pickups' ? PICKUP_TABS.slice(0, 1) : TABS.slice(0, -1);
  return work.find((tab) => tabCount(counts, tab) > 0) ?? defaultTabOf(scope);
}

export const FILTER_FIELDS = [
  'deliveryMethod',
  'attention',
  'cancelKind',
  'paid',
  'shipped',
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** The filter fields and sort fields each list offers (Pickups has no courier, fleet or carrier). */
export const filterFieldsOf = (scope: Scope): readonly FilterField[] =>
  scope === 'pickups' ? ['cancelKind', 'paid'] : FILTER_FIELDS;
export const sortsOf = (scope: Scope): readonly Sort[] =>
  scope === 'pickups' ? ['paid', 'ready', 'delivered', 'total'] : SORTS;

/** The conditions of the filter panel; each is one value. */
export interface Filters {
  readonly deliveryMethod?: DeliveryMethod;
  readonly attention?: Attention;
  readonly cancelKind?: CancelKind;
  readonly paid?: DatePreset;
  readonly shipped?: DatePreset;
}

export const filterCount = (filters: Filters): number => Object.keys(filters).length;

/** The filters a panel answer holds: only a known value of a known field. */
export function filtersOf(values: Readonly<Record<string, string>>): Filters {
  const next: {
    deliveryMethod?: DeliveryMethod;
    attention?: Attention;
    cancelKind?: CancelKind;
    paid?: DatePreset;
    shipped?: DatePreset;
  } = {};
  const method = DELIVERY_METHODS.find((value) => value === values['deliveryMethod']);
  if (method !== undefined) next.deliveryMethod = method;
  const attention = ATTENTIONS.find((value) => value === values['attention']);
  if (attention !== undefined) next.attention = attention;
  const cancelKind = CANCEL_KINDS.find((value) => value === values['cancelKind']);
  if (cancelKind !== undefined) next.cancelKind = cancelKind;
  const paid = values['paid'];
  if (isDatePreset(paid)) next.paid = paid;
  const shipped = values['shipped'];
  if (isDatePreset(shipped)) next.shipped = shipped;
  return next;
}

/**
 * "Any problem" is the Problems tab itself, so a filter of it there says nothing; the Problems tab
 * and the pickup method (no pickup here) never combine either.
 */
export function filtersOnTab(filters: Filters, tab: Tab): Filters {
  const drop = tab === 'courier-problems' && filters.attention === 'any' ? 'attention' : null;
  if (drop === null) return filters;
  return Object.fromEntries(Object.entries(filters).filter(([field]) => field !== drop));
}

/** The sort a queue tab opens with (page numbers only): Waiting for courier, longest waiting first. */
const QUEUE_SORTS: Partial<Record<Tab, Sort>> = {
  'courier-waiting': 'ready',
  // Waiting for collection: the oldest ready mark first, the one the automatic cancel reaches first.
  'pickup-waiting': 'ready',
};

/**
 * Waiting for courier opens longest waiting first (the oldest ready mark; page numbers only;
 * Previous and next walks newest payment first). Leaving it goes back to the default when the sort
 * on show was the queue's own.
 */
export function sortOnTab(
  query: Pick<Query, 'sort' | 'direction'>,
  tab: Tab,
): Pick<Query, 'sort' | 'direction'> {
  const isQueueSort = Object.values(QUEUE_SORTS).some(
    (sort) => query.sort === sort && query.direction === 'asc',
  );
  const isDefault =
    isQueueSort ||
    (query.sort === DEFAULT_QUERY.sort && query.direction === DEFAULT_QUERY.direction);
  const queueSort = QUEUE_SORTS[tab];
  if (queueSort !== undefined) {
    return isDefault ? { sort: queueSort, direction: 'asc' } : query;
  }
  return isQueueSort
    ? { sort: DEFAULT_QUERY.sort, direction: DEFAULT_QUERY.direction }
    : { sort: query.sort, direction: query.direction };
}

export interface Query {
  readonly tab: Tab;
  /** What was typed, trimmed; the scope and its length decide what is sent. */
  readonly q: string;
  readonly scope: SearchScope;
  readonly filters: Filters;
  /** One seller's shipments, from a link (`?sellerId=`); the panel has no picker for it. */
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
  scope: 'name',
  filters: {},
  sellerId: null,
  sort: 'paid',
  direction: 'desc',
  page: 1,
  cursors: [],
};
