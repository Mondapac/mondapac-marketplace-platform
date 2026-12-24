import type { MarketDay } from './facts';
import { daysOf, delta, type DayRange, type Delta } from './period';

/**
 * The marketplace-wide numbers of one Market day, summed over every seller from
 * `reporting.daily_seller_sales` (dashboards upgrade phase 5). Money is minor units of the
 * Market's currency; refunds are NEGATIVE, as the rollup stores them (goods only: GMV counts goods
 * without shipping).
 */
export interface DayTotals {
  readonly day: MarketDay;
  readonly ordersPaid: number;
  readonly goodsAmount: bigint;
  readonly goodsTax: bigint;
  readonly ordersCancelled: number;
  readonly ordersShipped: number;
  readonly ordersShippedOnTime: number;
  readonly ordersDelivered: number;
  readonly refunds: number;
  readonly refundGoodsAmount: bigint;
  readonly refundGoodsTax: bigint;
}

export const emptyDay = (day: MarketDay): DayTotals => ({
  day,
  ordersPaid: 0,
  goodsAmount: 0n,
  goodsTax: 0n,
  ordersCancelled: 0,
  ordersShipped: 0,
  ordersShippedOnTime: 0,
  ordersDelivered: 0,
  refunds: 0,
  refundGoodsAmount: 0n,
  refundGoodsTax: 0n,
});

/** One row for every day of `range`, oldest first; a day with no fact is all zeros. */
export function fillDays(range: DayRange, rows: readonly DayTotals[]): DayTotals[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return daysOf(range).map((day) => byDay.get(day) ?? emptyDay(day));
}

/** A ratio in basis points (1250 is 12.5%), rounded half up; null when the denominator is 0. */
export function ratioBp(numerator: number | bigint, denominator: number | bigint): number | null {
  const top = BigInt(numerator);
  const bottom = BigInt(denominator);
  if (bottom <= 0n) return null;
  return Number((top * 10000n * 2n + bottom) / (bottom * 2n));
}

/** `numerator / denominator` of minor units, rounded half up; null when the denominator is 0. */
export function averageMinor(total: bigint, count: number): bigint | null {
  if (count <= 0) return null;
  const divisor = BigInt(count);
  return (total * 2n + divisor) / (divisor * 2n);
}

export function sumDays(days: readonly DayTotals[]): Omit<DayTotals, 'day'> {
  return days.reduce<Omit<DayTotals, 'day'>>(
    (sum, row) => ({
      ordersPaid: sum.ordersPaid + row.ordersPaid,
      goodsAmount: sum.goodsAmount + row.goodsAmount,
      goodsTax: sum.goodsTax + row.goodsTax,
      ordersCancelled: sum.ordersCancelled + row.ordersCancelled,
      ordersShipped: sum.ordersShipped + row.ordersShipped,
      ordersShippedOnTime: sum.ordersShippedOnTime + row.ordersShippedOnTime,
      ordersDelivered: sum.ordersDelivered + row.ordersDelivered,
      refunds: sum.refunds + row.refunds,
      refundGoodsAmount: sum.refundGoodsAmount + row.refundGoodsAmount,
      refundGoodsTax: sum.refundGoodsTax + row.refundGoodsTax,
    }),
    {
      ordersPaid: 0,
      goodsAmount: 0n,
      goodsTax: 0n,
      ordersCancelled: 0,
      ordersShipped: 0,
      ordersShippedOnTime: 0,
      ordersDelivered: 0,
      refunds: 0,
      refundGoodsAmount: 0n,
      refundGoodsTax: 0n,
    },
  );
}

/** The operational numbers of a range (no money): they need only `ordering.order.view`. */
export interface OperationsKpis {
  readonly ordersPaid: number;
  readonly ordersCancelled: number;
  /** Cancelled ÷ paid, basis points; null with no paid order. */
  readonly cancelRateBp: number | null;
  readonly ordersShipped: number;
  /**
   * Shipped by the delivery promise ÷ shipped, basis points; null with no shipped order. Orders
   * still unshipped past their promise are not in the rollup yet (FE-067), so this can read
   * better than the truth.
   */
  readonly onTimeRateBp: number | null;
  /** Seller orders delivered in the period (the last step of the order flow). */
  readonly ordersDelivered: number;
  readonly refunds: number;
}

export function operationsOf(days: readonly DayTotals[]): OperationsKpis {
  const sum = sumDays(days);
  return {
    ordersPaid: sum.ordersPaid,
    ordersCancelled: sum.ordersCancelled,
    cancelRateBp: ratioBp(sum.ordersCancelled, sum.ordersPaid),
    ordersShipped: sum.ordersShipped,
    onTimeRateBp: ratioBp(sum.ordersShippedOnTime, sum.ordersShipped),
    ordersDelivered: sum.ordersDelivered,
    refunds: sum.refunds,
  };
}

/** The money numbers of a range (they need `commission-payouts.settlement.view`). */
export interface FinanceKpis {
  /** Goods of the paid seller orders, shipping apart. */
  readonly gmvWithTax: bigint;
  readonly gmvWithoutTax: bigint;
  /** Goods refunded on their refund day, a positive amount; refunds never lower GMV. */
  readonly refundedWithTax: bigint;
  /** Refunded ÷ GMV, basis points; null with no GMV. */
  readonly refundRateBp: number | null;
  /** GMV minus the refunds of the same range. */
  readonly netSalesWithTax: bigint;
  /** GMV ÷ paid seller orders (with tax); null with no paid order. */
  readonly averageOrderWithTax: bigint | null;
}

export function financeOf(days: readonly DayTotals[]): FinanceKpis {
  const sum = sumDays(days);
  const refunded = -sum.refundGoodsAmount;
  return {
    gmvWithTax: sum.goodsAmount,
    gmvWithoutTax: sum.goodsAmount - sum.goodsTax,
    refundedWithTax: refunded,
    refundRateBp: ratioBp(refunded, sum.goodsAmount),
    netSalesWithTax: sum.goodsAmount - refunded,
    averageOrderWithTax: averageMinor(sum.goodsAmount, sum.ordersPaid),
  };
}

/** One row of the top-sellers table: a seller's goods sold, orders, on-time and refund rates. */
export interface TopSellerRow {
  readonly sellerId: string;
  readonly gmvWithTax: bigint;
  readonly ordersPaid: number;
  /** Shipped by the promise ÷ shipped, basis points; null with no shipped order. */
  readonly onTimeRateBp: number | null;
  /** Refunded goods ÷ GMV of the same range, basis points; null with no GMV. */
  readonly refundRateBp: number | null;
}

export function topSellerRowOf(seller: {
  readonly sellerId: string;
  readonly ordersPaid: number;
  readonly goodsAmount: bigint;
  readonly ordersShipped: number;
  readonly ordersShippedOnTime: number;
  readonly refundGoodsAmount: bigint;
}): TopSellerRow {
  return {
    sellerId: seller.sellerId,
    gmvWithTax: seller.goodsAmount,
    ordersPaid: seller.ordersPaid,
    onTimeRateBp: ratioBp(seller.ordersShippedOnTime, seller.ordersShipped),
    refundRateBp: ratioBp(-seller.refundGoodsAmount, seller.goodsAmount),
  };
}

/** One row of the top-categories list: goods sold in the category and its orders. */
export interface TopCategoryRow {
  readonly categoryId: string;
  readonly salesWithTax: bigint;
  /** The same category in the period before (0 with no sale), wherever it ranked then. */
  readonly previousSalesWithTax: bigint;
  readonly orders: number;
}

/** Every category that is not one of the rows, added up, in the period and the one before. */
export interface OtherCategories {
  readonly salesWithTax: bigint;
  readonly previousSalesWithTax: bigint;
}

interface CategorySales {
  readonly categoryId: string;
  readonly orders: number;
  readonly salesAmount: bigint;
}

/**
 * The top categories against the period before. The rows keep the ranking of the current period and
 * each is compared with ITSELF, so a category that climbed into the list shows its real rise; what
 * is left of both totals is `other` (null when neither period sold anything outside the rows).
 * Goods sold are not netted against refunds: every figure is gross, like GMV.
 */
export function topCategoriesOf(input: {
  readonly top: readonly CategorySales[];
  readonly total: bigint;
  /** The categories of `top` in the period before; one with no sale then has no entry. */
  readonly previousOfTop: readonly CategorySales[];
  readonly previousTotal: bigint;
}): { readonly rows: readonly TopCategoryRow[]; readonly other: OtherCategories | null } {
  const before = new Map(input.previousOfTop.map((row) => [row.categoryId, row.salesAmount]));
  const rows = input.top.map((category) => ({
    categoryId: category.categoryId,
    salesWithTax: category.salesAmount,
    previousSalesWithTax: before.get(category.categoryId) ?? 0n,
    orders: category.orders,
  }));
  // The statements of a read-only unit share no snapshot (ADR-0025): a day rebuilt between two of
  // them can leave a remainder below zero, which is no sale.
  const rest = (total: bigint, named: readonly bigint[]): bigint => {
    const left = named.reduce((sum, amount) => sum - amount, total);
    return left > 0n ? left : 0n;
  };
  const other = {
    salesWithTax: rest(
      input.total,
      rows.map((row) => row.salesWithTax),
    ),
    previousSalesWithTax: rest(
      input.previousTotal,
      rows.map((row) => row.previousSalesWithTax),
    ),
  };
  return {
    rows,
    other: other.salesWithTax > 0n || other.previousSalesWithTax > 0n ? other : null,
  };
}

/** Smallest previous count that gets a percentage; below it the change reads "n/a". */
export const MIN_COUNT_BASE = 5;
/** Smallest previous amount (minor units, 100.00 of the currency) that gets a percentage. */
export const MIN_MONEY_BASE = 10_000n;

const NA: Delta = { value: 0, direction: 'flat', state: 'na' };

/**
 * The change of a rate between two periods, in basis points of difference (the move from 2.0% to
 * 3.5% is +150), not a percentage of a percentage; `na` when either period has no rate or the previous period is too small to judge (the same minimum
 * bases as a count or an amount).
 */
export function rateDelta(
  current: number | null,
  previous: number | null,
  baseIsEnough: boolean,
): Delta {
  if (current === null || previous === null || !baseIsEnough) return NA;
  const change = current - previous;
  return {
    value: change,
    direction: change > 0 ? 'up' : change < 0 ? 'down' : 'flat',
    state: 'ok',
  };
}

export type KpiDeltas<K extends string> = Readonly<Record<K, Delta>>;

export function operationsDeltas(
  now: OperationsKpis,
  before: OperationsKpis,
): KpiDeltas<keyof OperationsKpis> {
  return {
    ordersPaid: delta(now.ordersPaid, before.ordersPaid, MIN_COUNT_BASE),
    ordersCancelled: delta(now.ordersCancelled, before.ordersCancelled, MIN_COUNT_BASE),
    cancelRateBp: rateDelta(
      now.cancelRateBp,
      before.cancelRateBp,
      before.ordersPaid >= MIN_COUNT_BASE,
    ),
    ordersShipped: delta(now.ordersShipped, before.ordersShipped, MIN_COUNT_BASE),
    onTimeRateBp: rateDelta(
      now.onTimeRateBp,
      before.onTimeRateBp,
      before.ordersShipped >= MIN_COUNT_BASE,
    ),
    ordersDelivered: delta(now.ordersDelivered, before.ordersDelivered, MIN_COUNT_BASE),
    refunds: delta(now.refunds, before.refunds, MIN_COUNT_BASE),
  };
}

export function financeDeltas(now: FinanceKpis, before: FinanceKpis): KpiDeltas<keyof FinanceKpis> {
  return {
    gmvWithTax: delta(now.gmvWithTax, before.gmvWithTax, MIN_MONEY_BASE),
    gmvWithoutTax: delta(now.gmvWithoutTax, before.gmvWithoutTax, MIN_MONEY_BASE),
    refundedWithTax: delta(now.refundedWithTax, before.refundedWithTax, MIN_MONEY_BASE),
    refundRateBp: rateDelta(
      now.refundRateBp,
      before.refundRateBp,
      before.gmvWithTax >= MIN_MONEY_BASE,
    ),
    netSalesWithTax: delta(now.netSalesWithTax, before.netSalesWithTax, MIN_MONEY_BASE),
    averageOrderWithTax:
      now.averageOrderWithTax === null || before.averageOrderWithTax === null
        ? NA
        : delta(now.averageOrderWithTax, before.averageOrderWithTax, MIN_MONEY_BASE),
  };
}
