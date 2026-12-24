import type { Id } from '@mondapac/shared-kernel';
import {
  DELIVERY_COST_STATUSES,
  isToldCost,
  type DeliveryCostStatus,
  type FreeDeliveryReason,
  type ToldCostStatus,
} from './delivery-cost';
import type { MarketDay } from './facts';
import { daysOf, delta, type DayRange, type Delta } from './period';

// The delivery cost report (PR 1.4): the sums of `reporting.delivery_costs` over a range of Market
// days, counted on the day each order was paid. Only a delivery whose cost can be told
// (`confirmed` or `estimate`) is in a figure; the others are counted beside it, never as zero, and
// so is what a courier billed that does not count. Pure.

/** What a set of deliveries brought in and cost, in minor units, tax included. */
export interface DeliveryFigures {
  /** Deliveries with a cost: the only ones in the figures below. */
  readonly deliveries: number;
  /** The delivery price before its discount. */
  readonly price: bigint;
  /** The delivery discount given to the buyer: "free delivery", which the platform pays for. */
  readonly freeDelivery: bigint;
  readonly refunded: bigint;
  /** `price` less `freeDelivery` less `refunded`. */
  readonly buyersPaid: bigint;
  /** The couriers' quotes at checkout. */
  readonly quoted: bigint;
  /** The courier prices expected before an invoice: 0 for a courier cancelled after it was booked. */
  readonly courierEstimate: bigint;
  /** The courier prices that count: billed on a confirmed invoice, else the estimate. */
  readonly courierPrice: bigint;
  readonly fees: bigint;
  /** The other counted charges of confirmed invoices; below zero for money given back. */
  readonly invoiceOther: bigint;
  /** `courierPrice` plus `fees` plus `invoiceOther`. */
  readonly courierCost: bigint;
  readonly creditedByMistake: bigint;
  /** `buyersPaid` less `courierCost` less `creditedByMistake`. */
  readonly result: bigint;
}

export const NO_FIGURES: DeliveryFigures = {
  deliveries: 0,
  price: 0n,
  freeDelivery: 0n,
  refunded: 0n,
  buyersPaid: 0n,
  quoted: 0n,
  courierEstimate: 0n,
  courierPrice: 0n,
  fees: 0n,
  invoiceOther: 0n,
  courierCost: 0n,
  creditedByMistake: 0n,
  result: 0n,
};

/** The deliveries left out of the figures, by why. */
export interface NotInResult {
  readonly waiting: number;
  readonly unknown: number;
  readonly notRecorded: number;
  readonly notCounted: number;
}

/** Charges in dispute on confirmed courier invoices: billed, and in no figure. */
export interface BilledCharges {
  readonly charges: number;
  /** Signed: a courier may bill money back. */
  readonly amount: bigint;
}

export interface DeliveryTally {
  readonly figures: DeliveryFigures;
  /** How many of `figures.deliveries` have a confirmed cost; the others are estimates. */
  readonly confirmed: number;
  readonly notInResult: NotInResult;
  readonly billedNotCounted: BilledCharges;
}

/**
 * One stored group: the deliveries of one key and one cost status. The figures count only when the
 * status is told; `figures.deliveries` is the group's size whatever its status. A null status is a
 * group of disputed charges for deliveries the platform does not know ({@link unplacedGroup}).
 */
export interface DeliveryGroup<K> {
  readonly key: K;
  readonly status: DeliveryCostStatus | null;
  readonly figures: DeliveryFigures;
  /** The charges in dispute, whatever the status. */
  readonly disputed: BilledCharges;
}

export const unplacedGroup = <K>(key: K, disputed: BilledCharges): DeliveryGroup<K> => ({
  key,
  status: null,
  figures: NO_FIGURES,
  disputed,
});

/** The disputed charges of one fleet's invoices of one day that belong to no known delivery. */
export interface UnplacedCharges {
  readonly issuedOn: MarketDay;
  readonly fleet: string;
  readonly billed: BilledCharges;
}

const NOT_IN_RESULT = {
  waiting: 'waiting',
  unknown: 'unknown',
  'not-recorded': 'notRecorded',
  'not-counted': 'notCounted',
} as const satisfies Record<Exclude<DeliveryCostStatus, ToldCostStatus>, keyof NotInResult>;

export const isDeliveryCostStatus = (value: string): value is DeliveryCostStatus =>
  (DELIVERY_COST_STATUSES as readonly string[]).includes(value);

const EMPTY: DeliveryTally = {
  figures: NO_FIGURES,
  confirmed: 0,
  notInResult: { waiting: 0, unknown: 0, notRecorded: 0, notCounted: 0 },
  billedNotCounted: { charges: 0, amount: 0n },
};

export function addFigures(a: DeliveryFigures, b: DeliveryFigures): DeliveryFigures {
  return {
    deliveries: a.deliveries + b.deliveries,
    price: a.price + b.price,
    freeDelivery: a.freeDelivery + b.freeDelivery,
    refunded: a.refunded + b.refunded,
    buyersPaid: a.buyersPaid + b.buyersPaid,
    quoted: a.quoted + b.quoted,
    courierEstimate: a.courierEstimate + b.courierEstimate,
    courierPrice: a.courierPrice + b.courierPrice,
    fees: a.fees + b.fees,
    invoiceOther: a.invoiceOther + b.invoiceOther,
    courierCost: a.courierCost + b.courierCost,
    creditedByMistake: a.creditedByMistake + b.creditedByMistake,
    result: a.result + b.result,
  };
}

function withGroup(before: DeliveryTally, group: DeliveryGroup<unknown>): DeliveryTally {
  const { billedNotCounted } = before;
  const tally = {
    ...before,
    billedNotCounted: {
      charges: billedNotCounted.charges + group.disputed.charges,
      amount: billedNotCounted.amount + group.disputed.amount,
    },
  };
  if (group.status === null) return tally;
  if (isToldCost(group.status)) {
    return {
      ...tally,
      figures: addFigures(tally.figures, group.figures),
      confirmed: tally.confirmed + (group.status === 'confirmed' ? group.figures.deliveries : 0),
    };
  }
  const field = NOT_IN_RESULT[group.status];
  return {
    ...tally,
    notInResult: {
      ...tally.notInResult,
      [field]: tally.notInResult[field] + group.figures.deliveries,
    },
  };
}

export const tallyOf = (groups: readonly DeliveryGroup<unknown>[]): DeliveryTally =>
  groups.reduce(withGroup, EMPTY);

/** The groups added up per `keyOf`, in no particular order. */
export function tallyBy<K, T>(
  groups: readonly DeliveryGroup<K>[],
  keyOf: (key: K) => T,
): Map<T, DeliveryTally> {
  const tallies = new Map<T, DeliveryTally>();
  for (const group of groups) {
    const key = keyOf(group.key);
    tallies.set(key, withGroup(tallies.get(key) ?? EMPTY, group));
  }
  return tallies;
}

/** The average, rounded half away from zero; null with nothing to divide by. */
export function averageOf(total: bigint, count: number): bigint | null {
  if (count <= 0) return null;
  const by = BigInt(count);
  const size = total < 0n ? -total : total;
  const rounded = (size * 2n + by) / (by * 2n);
  return total < 0n ? -rounded : rounded;
}

/** Every Market day of the range, oldest first; a day with no delivery is all zeros. */
export function dailyTallies(
  range: DayRange,
  groups: readonly DeliveryGroup<MarketDay>[],
): { readonly day: MarketDay; readonly tally: DeliveryTally }[] {
  const byDay = tallyBy(groups, (day) => day);
  return daysOf(range).map((day) => ({ day, tally: byDay.get(day) ?? EMPTY }));
}

/** The rows of "Where the result comes from", in the order they are shown. */
export const BRIDGE_ROWS = [
  'margin',
  'free-delivery',
  'refunded',
  'courier-changed',
  'courier-cancelled',
  'invoice-difference',
  'courier-fees',
  'credited-to-stores',
] as const;
export type BridgeRow = (typeof BRIDGE_ROWS)[number];

/**
 * How the result comes about: the margin over the quotes less each cost. The rows add up exactly to
 * the result; a zero row is left out. `cancelledQuotes` are the quotes of the deliveries whose
 * booked courier was cancelled: that courier's price is not paid, so the row is a gain that offsets
 * the refund. It is kept apart from a courier that was changed for a dearer or cheaper one.
 * `invoice-difference` is what confirmed invoices changed: the price expected less the one billed,
 * and their other charges. A billed fee is in `courier-fees`.
 */
export function resultBridge(
  figures: DeliveryFigures,
  cancelledQuotes: bigint,
): { readonly row: BridgeRow; readonly amount: bigint }[] {
  const amounts: Record<BridgeRow, bigint> = {
    margin: figures.price - figures.quoted,
    'free-delivery': -figures.freeDelivery,
    refunded: -figures.refunded,
    'courier-changed': figures.quoted - figures.courierEstimate - cancelledQuotes,
    'courier-cancelled': cancelledQuotes,
    'invoice-difference': figures.courierEstimate - figures.courierPrice - figures.invoiceOther,
    'courier-fees': -figures.fees,
    'credited-to-stores': -figures.creditedByMistake,
  };
  return BRIDGE_ROWS.filter((row) => amounts[row] !== 0n).map((row) => ({
    row,
    amount: amounts[row],
  }));
}

/** The fleet, region and method of a group, as stored. */
export interface DeliveryRoute {
  readonly bookedFleet: string | null;
  readonly quotedFleet: string | null;
  readonly deliveryState: string | null;
  /** Null for a charge that belongs to no known delivery. */
  readonly deliveryMethod: string | null;
}

/** The fleet a delivery counts under: the one booked last, else the one quoted. */
export const courierOf = (route: DeliveryRoute): string | null =>
  route.bookedFleet ?? route.quotedFleet;

export interface BreakdownRow<K> {
  readonly key: K;
  readonly tally: DeliveryTally;
}

/** The rows by courier cost, dearest first; equal costs by key, an unknown key (null) last. */
export function breakdownRows<K extends string | null>(
  tallies: ReadonlyMap<K, DeliveryTally>,
): BreakdownRow<K>[] {
  return [...tallies]
    .map(([key, tally]) => ({ key, tally }))
    .sort((a, b) => {
      const [left, right] = [a.tally.figures.courierCost, b.tally.figures.courierCost];
      if (left !== right) return left > right ? -1 : 1;
      if (a.key === b.key) return 0;
      if (a.key === null) return 1;
      if (b.key === null) return -1;
      return a.key < b.key ? -1 : 1;
    });
}

/** The rows with at least one delivery in the result: what the page shows. */
export const inResult = <K>(rows: readonly BreakdownRow<K>[]): BreakdownRow<K>[] =>
  rows.filter((row) => row.tally.figures.deliveries > 0);

/** The stores the page names; the rest are one row. The export lists them all. */
export const TOP_STORES = 10;

export interface StoreBreakdown {
  readonly top: readonly BreakdownRow<Id<'Seller'>>[];
  /** The stores after the first {@link TOP_STORES}, together; null when there are none. */
  readonly others: { readonly stores: number; readonly figures: DeliveryFigures } | null;
}

export function storeBreakdown(rows: readonly BreakdownRow<Id<'Seller'>>[]): StoreBreakdown {
  const shown = inResult(rows);
  const rest = shown.slice(TOP_STORES);
  return {
    top: shown.slice(0, TOP_STORES),
    others:
      rest.length === 0
        ? null
        : {
            stores: rest.length,
            figures: rest.reduce((sum, row) => addFigures(sum, row.tally.figures), NO_FIGURES),
          },
  };
}

/** Why the discounted deliveries in the result were free; `not-recorded` for an older order. */
export const FREE_DELIVERY_REASONS = ['threshold', 'offer', 'both', 'not-recorded'] as const;

export interface FreeDeliveryRow {
  readonly reason: FreeDeliveryReason | 'not-recorded';
  readonly deliveries: number;
  readonly amount: bigint;
}

/** One row per reason that has a delivery, in a fixed order. */
export function freeDeliveryRows(
  groups: readonly {
    readonly reason: FreeDeliveryReason | null;
    readonly deliveries: number;
    readonly amount: bigint;
  }[],
): FreeDeliveryRow[] {
  return FREE_DELIVERY_REASONS.flatMap((reason) => {
    const found = groups.find((group) => (group.reason ?? 'not-recorded') === reason);
    return found === undefined || found.deliveries === 0
      ? []
      : [{ reason, deliveries: found.deliveries, amount: found.amount }];
  });
}

/** The most losses the page lists. */
export const BIGGEST_LOSSES = 10;

/** One delivery that lost money, with the amounts its reasons are read from. */
export interface DeliveryLoss {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  readonly paidDay: MarketDay;
  readonly price: bigint;
  readonly freeDelivery: bigint;
  readonly refunded: bigint;
  readonly buyerPaid: bigint;
  readonly quoted: bigint;
  readonly courierEstimate: bigint;
  readonly courierPrice: bigint;
  readonly fees: bigint;
  readonly invoiceOther: bigint;
  readonly courierCost: bigint;
  readonly creditedByMistake: bigint;
  readonly result: bigint;
}

export const LOSS_REASONS = [
  'free-delivery',
  'refunded',
  'courier-changed',
  'invoice-difference',
  'courier-fees',
  'credited-to-stores',
  'price-below-quote',
] as const;
export type LossReason = (typeof LOSS_REASONS)[number];

/**
 * What made a delivery lose money, the largest amount first (equal amounts in the order of
 * {@link LOSS_REASONS}). A loss always has at least one: the result is the sum of these amounts,
 * less gains.
 */
export function lossReasons(loss: DeliveryLoss): LossReason[] {
  const amounts: Record<LossReason, bigint> = {
    'free-delivery': loss.freeDelivery,
    refunded: loss.refunded,
    'courier-changed': loss.courierEstimate - loss.quoted,
    'invoice-difference': loss.courierPrice - loss.courierEstimate + loss.invoiceOther,
    'courier-fees': loss.fees,
    'credited-to-stores': loss.creditedByMistake,
    'price-below-quote': loss.quoted - loss.price,
  };
  return LOSS_REASONS.filter((reason) => amounts[reason] > 0n).sort((a, b) =>
    amounts[a] === amounts[b] ? 0 : amounts[a] > amounts[b] ? -1 : 1,
  );
}

/** The figures of a period against the period before. */
export interface DeliveryChanges {
  readonly deliveries: Delta;
  readonly buyersPaid: Delta;
  readonly courierCost: Delta;
  readonly freeDelivery: Delta;
}

/** `na` where the period before had nothing. The result has no percentage: it can cross zero. */
export const changesOf = (
  current: DeliveryFigures,
  previous: DeliveryFigures,
): DeliveryChanges => ({
  deliveries: delta(current.deliveries, previous.deliveries),
  buyersPaid: delta(current.buyersPaid, previous.buyersPaid),
  courierCost: delta(current.courierCost, previous.courierCost),
  freeDelivery: delta(current.freeDelivery, previous.freeDelivery),
});

/** Whether the deliveries paid before the report existed are all in it. */
export interface DeliveryHistory {
  readonly finished: boolean;
  /** While unfinished, the first day the report is complete from; null before the backfill starts. */
  readonly completeFrom: MarketDay | null;
}
