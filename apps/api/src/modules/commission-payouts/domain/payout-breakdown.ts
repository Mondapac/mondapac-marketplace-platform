import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { isCredit, type LedgerEntry } from './ledger';

// What one order gave a payout (accounting PR 2.4): the ledger rows behind the net amount the
// payout took for a seller order, summed into the columns people read. The ledger goes on after a
// payout (a refund, a dispute), and those rows belong to a later payout; so the rows counted are
// the ones that made the amount when it was taken, never all rows of today.

/** The columns of one order, signed as they change the seller's money; they add up to `net`. */
export interface BreakdownSums {
  readonly sales: bigint;
  readonly delivery: bigint;
  /** Zero or below. */
  readonly commission: bigint;
  /** Goods and delivery fees refunded, less the commission returned on them. Zero or below. */
  readonly refunds: bigint;
  /** Everything else: disputes, cashback the seller funded, tax on the commission. */
  readonly other: bigint;
  readonly net: bigint;
}

/** The commission rates stored with the order's lines when it was paid, lowest and highest. */
export interface CommissionRateRange {
  readonly minBps: number;
  readonly maxBps: number;
}

export interface PayoutOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** Null only when the ledger has no row of the order. */
  readonly orderId: Id<'Order'> | null;
  /** When the order was paid; null only when the ledger has no row of the order. */
  readonly paidAt: Temporal.Instant | null;
  /** What the payout took for the order. */
  readonly net: bigint;
  /** Null when no moment of the ledger gives `net`: the amount is right, its parts are not known. */
  readonly sums: BreakdownSums | null;
  readonly rate: CommissionRateRange | null;
}

/** The part of a ledger row the breakdown reads; times in epoch milliseconds, rows are many. */
export type BreakdownEntry = Pick<LedgerEntry, 'sellerOrderId' | 'orderId' | 'kind' | 'rateBps'> & {
  readonly amountMinor: bigint;
  readonly occurredAtMs: number;
  readonly recordedAtMs: number;
};

const signed = (entry: BreakdownEntry): bigint =>
  isCredit(entry.kind) ? entry.amountMinor : -entry.amountMinor;

const byRecorded = (a: BreakdownEntry, b: BreakdownEntry): number =>
  a.recordedAtMs - b.recordedAtMs;

/**
 * The rows that made `amount`. A payout takes what the order is worth at one moment, so some
 * prefix of the rows (whole moments, never half of one) adds up to it. More than one can: the
 * newest up to `takenAt` wins, else the first after it (the run reads its clock when it starts, so
 * a row may be recorded a little later and still be counted).
 */
export function countedRows<E extends BreakdownEntry>(
  amount: bigint,
  takenAt: Temporal.Instant,
  entries: readonly E[],
): readonly E[] | null {
  const rows = [...entries].sort(byRecorded);
  const taken = takenAt.epochMilliseconds;
  let running = 0n;
  let before = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    running += signed(row);
    const at = row.recordedAtMs;
    if (rows[index + 1]?.recordedAtMs === at) continue;
    if (running !== amount) continue;
    if (at > taken) return before > 0 ? rows.slice(0, before) : rows.slice(0, index + 1);
    before = index + 1;
  }
  return before > 0 ? rows.slice(0, before) : null;
}

function sumsOf(rows: readonly BreakdownEntry[]): BreakdownSums {
  let sales = 0n;
  let delivery = 0n;
  let commission = 0n;
  let refunds = 0n;
  let other = 0n;
  for (const row of rows) {
    const value = signed(row);
    switch (row.kind) {
      case 'sale':
        sales += value;
        break;
      case 'shipping':
        delivery += value;
        break;
      case 'commission':
        commission += value;
        break;
      case 'refund-sale':
      case 'refund-shipping':
      case 'refund-commission':
        refunds += value;
        break;
      default:
        other += value;
    }
  }
  return {
    sales,
    delivery,
    commission,
    refunds,
    other,
    net: sales + delivery + commission + refunds + other,
  };
}

function rateOf(entries: readonly BreakdownEntry[]): CommissionRateRange | null {
  const rates = entries.flatMap((entry) =>
    entry.kind === 'commission' && entry.rateBps !== null ? [entry.rateBps] : [],
  );
  return rates.length === 0 ? null : { minBps: Math.min(...rates), maxBps: Math.max(...rates) };
}

/** One order of a payout created at `takenAt`, from every ledger row of the seller order. */
export function payoutOrderOf(
  item: { readonly sellerOrderId: Id<'SellerOrder'>; readonly amount: bigint },
  takenAt: Temporal.Instant,
  entries: readonly BreakdownEntry[],
): PayoutOrder {
  const counted = countedRows(item.amount, takenAt, entries);
  // The payment's own rows are the first fact of an order.
  const first = [...entries].sort(
    (a, b) =>
      Number(b.kind === 'sale') - Number(a.kind === 'sale') || a.occurredAtMs - b.occurredAtMs,
  )[0];
  return {
    sellerOrderId: item.sellerOrderId,
    orderId: first?.orderId ?? null,
    paidAt: first === undefined ? null : Temporal.Instant.fromEpochMilliseconds(first.occurredAtMs),
    net: item.amount,
    sums: counted === null ? null : sumsOf(counted),
    rate: rateOf(entries),
  };
}

export interface PayoutOrderTotals extends BreakdownSums {
  /** Orders whose parts are not known: they count in `net` only. */
  readonly withoutParts: number;
}

/** The Total row: `net` over every order, the parts over the orders whose parts are known. */
export function totalOf(orders: readonly PayoutOrder[]): PayoutOrderTotals {
  let [sales, delivery, commission, refunds, other, net] = [0n, 0n, 0n, 0n, 0n, 0n];
  let withoutParts = 0;
  for (const order of orders) {
    net += order.net;
    if (order.sums === null) {
      withoutParts += 1;
      continue;
    }
    sales += order.sums.sales;
    delivery += order.sums.delivery;
    commission += order.sums.commission;
    refunds += order.sums.refunds;
    other += order.sums.other;
  }
  return { sales, delivery, commission, refunds, other, net, withoutParts };
}

// The list -----------------------------------------------------------------------------------------

export const PAYOUT_ORDER_VIEWS = ['all', 'refunded', 'other'] as const;
/** `refunded`: something was refunded before the payout. `other`: a dispute or cashback counted. */
export type PayoutOrderView = (typeof PAYOUT_ORDER_VIEWS)[number];

export const PAYOUT_ORDER_SORT_KEYS = ['paid', 'net', 'sales', 'commission', 'refunds'] as const;
export type PayoutOrderSortKey = (typeof PAYOUT_ORDER_SORT_KEYS)[number];

export const PAYOUT_ORDER_ROW_ACTIONS = ['open-order'] as const;
export type PayoutOrderRowAction = (typeof PAYOUT_ORDER_ROW_ACTIONS)[number];

export const PAYOUT_ORDER_EXPORT_COLUMNS = ['paid', 'rate', 'other', 'order-id'] as const;
export type PayoutOrderExportColumn = (typeof PAYOUT_ORDER_EXPORT_COLUMNS)[number];

export interface PayoutOrderFilter {
  readonly view: PayoutOrderView;
  /** A seller order or order id typed as one. */
  readonly id: string | null;
  /** The order of a typed reference; null for no such search. */
  readonly orderId: Id<'Order'> | null;
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
  readonly minNet: bigint | null;
  readonly maxNet: bigint | null;
}

export const inView = (order: PayoutOrder, view: PayoutOrderView): boolean =>
  view === 'all' ||
  (order.sums !== null && (view === 'refunded' ? order.sums.refunds : order.sums.other) !== 0n);

export function matches(order: PayoutOrder, filter: PayoutOrderFilter): boolean {
  const paid = order.paidAt?.epochMilliseconds ?? null;
  return (
    inView(order, filter.view) &&
    (filter.id === null || order.sellerOrderId === filter.id || order.orderId === filter.id) &&
    (filter.orderId === null || order.orderId === filter.orderId) &&
    (filter.from === null || (paid !== null && paid >= filter.from.epochMilliseconds)) &&
    (filter.to === null || (paid !== null && paid < filter.to.epochMilliseconds)) &&
    (filter.minNet === null || order.net >= filter.minNet) &&
    (filter.maxNet === null || order.net <= filter.maxNet)
  );
}

/** What a sort compares; null when it is not known. */
function sortValue(order: PayoutOrder, key: PayoutOrderSortKey): bigint | null {
  switch (key) {
    case 'paid':
      return order.paidAt === null ? null : BigInt(order.paidAt.epochMilliseconds);
    case 'net':
      return order.net;
    case 'sales':
      return order.sums?.sales ?? null;
    // Largest first means the most commission, or the most given back, not the number nearest zero.
    case 'commission':
      return order.sums === null ? null : -order.sums.commission;
    case 'refunds':
      return order.sums === null ? null : -order.sums.refunds;
  }
}

/** The orders in the sort's order, ties by seller order id; what is not known last either way. */
export function sortOrders(
  orders: readonly PayoutOrder[],
  sort: { readonly key: PayoutOrderSortKey; readonly direction: 'asc' | 'desc' },
): readonly PayoutOrder[] {
  const flip = sort.direction === 'asc' ? 1 : -1;
  return orders
    .map((order) => ({ order, value: sortValue(order, sort.key) }))
    .sort((a, b) => {
      if (a.value !== b.value) {
        if (a.value === null) return 1;
        if (b.value === null) return -1;
        return a.value < b.value ? -flip : flip;
      }
      return a.order.sellerOrderId < b.order.sellerOrderId ? -flip : flip;
    })
    .map(({ order }) => order);
}
