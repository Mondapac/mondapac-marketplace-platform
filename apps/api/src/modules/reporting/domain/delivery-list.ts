import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import {
  DELIVERY_COST_STATUSES,
  type CourierPriceSource,
  type DeliveryCostStatus,
  type DeliveryStage,
  type FreeDeliveryReason,
} from './delivery-cost';
import type { MarketDay } from './facts';

// The Deliveries list of the delivery cost page (PR 2.3; a super list): one row per paid courier
// seller order, read from the table the report adds up, so a figure of the report can be followed to
// its rows. What the platform paid needs `shipping.carrier-delivery.view`; the list has no totals of
// money for anybody.

export const DELIVERY_TABS = [
  'all',
  'loss',
  'cost-over-cap',
  'in-progress',
  'delivered',
  'cancelled',
] as const;
export type DeliveryTab = (typeof DELIVERY_TABS)[number];

export const DELIVERY_SORT_KEYS = [
  'paid',
  'result',
  'courier-cost',
  'buyer-paid',
  'fleet-price',
  'margin',
] as const;
export type DeliverySortKey = (typeof DELIVERY_SORT_KEYS)[number];

/** The sorts that rank by what the platform pays: they need shipping's key. */
export const COST_SORT_KEYS: readonly DeliverySortKey[] = [
  'result',
  'courier-cost',
  'fleet-price',
  'margin',
];

export const DELIVERY_LIST_METHODS = ['instant', 'same_day', 'scheduled'] as const;

/** Asks for the rows without the value: an unknown state or courier, a discount without its reason. */
export const NOT_RECORDED = 'not-recorded';
/**
 * `known` asks for every delivery with a cost, confirmed or an estimate: the ones in the amounts of
 * the report, so a figure of it opens exactly its rows.
 */
export const COST_STATUS_FILTERS = ['known', ...DELIVERY_COST_STATUSES] as const;

export const FREE_DELIVERY_FILTERS = ['threshold', 'offer', 'both', NOT_RECORDED] as const;

/** The stages of the tabs that are a set of stages. */
export const TAB_STAGES: Readonly<
  Record<'in-progress' | 'delivered' | 'cancelled', readonly DeliveryStage[]>
> = {
  'in-progress': ['awaiting-acceptance', 'to-prepare', 'ready', 'shipped'],
  delivered: ['delivered'],
  cancelled: ['cancelled', 'refunded'],
};

export interface DeliverySort {
  readonly key: DeliverySortKey;
  readonly direction: 'asc' | 'desc';
}

/** The row a Previous/Next page starts after, newest payment first. */
export interface DeliveryCursor {
  readonly paidAt: Temporal.Instant;
  readonly paidDay: MarketDay;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

/** What the reader is asked for. Every field is an AND; null leaves it out. */
export interface DeliveryListFilter {
  /** `cost-over-cap` is a set of ids (ordering's flag): it arrives in `within`. */
  readonly tab: DeliveryTab;
  /** Every set must hold the row. */
  readonly within: readonly (readonly Id<'SellerOrder'>[])[];
  /** A seller order or order id, exact. */
  readonly id: string | null;
  readonly parties: {
    readonly sellerOrderIds: readonly Id<'SellerOrder'>[];
    readonly sellerIds: readonly Id<'Seller'>[];
  } | null;
  readonly deliveryMethod: (typeof DELIVERY_LIST_METHODS)[number] | null;
  /** The fleet quoted at placement. */
  readonly fleet: string | null;
  /** The booked courier, else the quoted one (as the report's breakdown), or `not-recorded`. */
  readonly courier: string | null;
  readonly state: string | null;
  readonly freeDelivery: (typeof FREE_DELIVERY_FILTERS)[number] | null;
  readonly costStatus: (typeof COST_STATUS_FILTERS)[number] | null;
  readonly sellerId: Id<'Seller'> | null;
  /** Market days of the payment, both included. */
  readonly from: MarketDay | null;
  readonly to: MarketDay | null;
}

/** One row as reporting holds it, in minor units of `currency`, tax included. */
export interface DeliveryRecord {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly paidAt: Temporal.Instant;
  readonly paidDay: MarketDay;
  readonly deliveryMethod: string;
  readonly state: string | null;
  readonly stage: DeliveryStage;
  readonly quotedFleet: string | null;
  readonly bookedFleet: string | null;
  readonly price: bigint;
  readonly discount: bigint;
  readonly freeDeliveryReason: FreeDeliveryReason | null;
  readonly refunded: bigint;
  readonly buyerPaid: bigint;
  readonly quote: bigint | null;
  readonly margin: bigint | null;
  readonly bookedPrice: bigint | null;
  readonly fees: bigint;
  readonly creditedByMistake: bigint;
  readonly costStatus: DeliveryCostStatus;
  /** Billed on a confirmed courier invoice, else the estimate; null without a cost. */
  readonly courierPrice: bigint | null;
  readonly priceSource: CourierPriceSource | null;
  readonly invoiceOther: bigint;
  readonly cost: bigint | null;
  readonly result: bigint | null;
}

export interface DeliveryTabCounts {
  readonly all: number;
  /** Null without the right to see costs. */
  readonly loss: number | null;
  /** Null when ordering could not answer. */
  readonly costOverCap: number | null;
  readonly inProgress: number;
  readonly delivered: number;
  readonly cancelled: number;
}

/** What the platform paid for one delivery: `shipping.carrier-delivery.view` only. */
export interface DeliveryRowCosts {
  /** Only `confirmed` and `estimate` have a cost and a result. */
  readonly status: DeliveryCostStatus;
  /** The courier that has, or last had, the delivery; else the quoted one. */
  readonly courier: string | null;
  /** The fleet's quote and the platform's margin at placement; null on an order older than quotes. */
  readonly fleetPrice: Money | null;
  readonly margin: Money | null;
  /** The courier booked instead of the quoted one; null without one. */
  readonly fallback: {
    readonly fleet: string;
    /** Null when it could not be read. */
    readonly price: Money | null;
    /** What its price is above the quote, never below zero. */
    readonly absorbed: Money | null;
  } | null;
  readonly fees: Money;
  /** Delivery money an old order credited to the store by mistake. */
  readonly creditedByMistake: Money;
  /** The price that counts: billed on a confirmed courier invoice, else the estimate. */
  readonly courierPrice: Money | null;
  /** Which price it is; null without one, and on a row not read since sources are kept. */
  readonly priceSource: CourierPriceSource | null;
  /** Adjustments, credits and a replaced courier, as invoiced or charged; negative is money back. */
  readonly otherInvoiceCharges: Money;
  /** `courierPrice` plus `fees` plus `otherInvoiceCharges`. */
  readonly courierCost: Money | null;
  readonly result: Money | null;
}

export function rowCostsOf(record: DeliveryRecord): DeliveryRowCosts {
  const { quotedFleet, bookedFleet, bookedPrice, quote, currency } = record;
  const money = (amount: bigint): Money => ({ amount, currency });
  const orNull = (amount: bigint | null) => (amount === null ? null : money(amount));
  const above = bookedPrice === null || quote === null ? null : bookedPrice - quote;
  return {
    status: record.costStatus,
    courier: bookedFleet ?? quotedFleet,
    fleetPrice: orNull(quote),
    margin: orNull(record.margin),
    fallback:
      bookedFleet === null || quotedFleet === null || bookedFleet === quotedFleet
        ? null
        : {
            fleet: bookedFleet,
            price: orNull(bookedPrice),
            absorbed: orNull(above !== null && above < 0n ? 0n : above),
          },
    fees: money(record.fees),
    creditedByMistake: money(record.creditedByMistake),
    courierPrice: orNull(record.courierPrice),
    priceSource: record.priceSource,
    otherInvoiceCharges: money(record.invoiceOther),
    courierCost: orNull(record.cost),
    result: orNull(record.result),
  };
}

/** The total of a tab without any other filter; null when it has no count. */
export function tabTotal(counts: DeliveryTabCounts, tab: DeliveryTab): number | null {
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
    default:
      return counts.all;
  }
}
