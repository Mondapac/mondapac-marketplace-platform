import { MIN_COUNT_BASE } from './admin-kpi';
import type { DiscountKind } from './discount-cost';

/** What one discount sold and cost in a range of Market days, cancelled orders left out. */
export interface DiscountSales {
  /** promotions' key; every zone of free delivery is `free-shipping`. */
  readonly key: string;
  readonly kind: DiscountKind;
  /** The seller orders it was used in, those of an unknown seller counted once per order. */
  readonly orders: number;
  /** Of `orders`, those whose seller order is not known: they add nothing to `sales`. */
  readonly unknownOrders: number;
  readonly sales: bigint;
  /** What still stands of it, after what refunds gave back. */
  readonly cost: bigint;
}

/** The key all zones of free delivery are summed under. */
export const FREE_DELIVERY_KEY = 'free-shipping';

/** Sums the zones of free delivery into one entry; the others stay. */
export function mergeFreeDelivery(rows: readonly DiscountSales[]): DiscountSales[] {
  const zones = rows.filter((row) => row.kind === 'free-shipping');
  const others = rows.filter((row) => row.kind !== 'free-shipping');
  if (zones.length === 0) return others;
  return [
    ...others,
    zones.reduce<DiscountSales>(
      (sum, zone) => ({
        ...sum,
        orders: sum.orders + zone.orders,
        unknownOrders: sum.unknownOrders + zone.unknownOrders,
        sales: sum.sales + zone.sales,
        cost: sum.cost + zone.cost,
      }),
      {
        key: FREE_DELIVERY_KEY,
        kind: 'free-shipping',
        orders: 0,
        unknownOrders: 0,
        sales: 0n,
        cost: 0n,
      },
    ),
  ];
}

/** The most rows the "Running discounts" card shows. */
export const MAX_RUNNING_ROWS = 5;

/** The discounts by sales, the largest first (ties: by key), for picking the rows. */
export const bySales = (rows: readonly DiscountSales[]): DiscountSales[] =>
  [...rows].sort((a, b) =>
    a.sales === b.sales ? (a.key < b.key ? -1 : 1) : a.sales > b.sales ? -1 : 1,
  );

/**
 * One row's figures of the period. `preparing`: the older uses are still being read. Used in 1 to 4
 * orders they are held back, so one order is not read off the card; used in none they are zero.
 */
export type RunningFigures =
  | { readonly status: 'preparing' }
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'available';
      readonly orders: number;
      /** Null when the seller order of none of them is known. */
      readonly sales: bigint | null;
      /** Some of the orders are missing from `sales`: they are older than the record of sellers. */
      readonly salesIncomplete: boolean;
      readonly cost: bigint;
    };

export function runningFiguresOf(
  sales: DiscountSales | undefined,
  historyRead: boolean,
): RunningFigures {
  if (!historyRead) return { status: 'preparing' };
  if (sales === undefined || sales.orders === 0) {
    return { status: 'available', orders: 0, sales: 0n, salesIncomplete: false, cost: 0n };
  }
  if (sales.orders < MIN_COUNT_BASE) {
    return { status: 'not-enough-data', minimum: MIN_COUNT_BASE };
  }
  return {
    status: 'available',
    orders: sales.orders,
    sales: sales.unknownOrders === sales.orders ? null : sales.sales,
    salesIncomplete: sales.unknownOrders > 0,
    cost: sales.cost,
  };
}
