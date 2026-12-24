import { MIN_COUNT_BASE, ratioBp, rateDelta } from './admin-kpi';
import { MIN_FUNNEL_BASE, MIN_FUNNEL_GROUP, engagementTotalsOf } from './engagement';
import type { EngagementDay } from './engagement';
import { delta, type Delta, type InstantWindow } from './period';

// The one figure of each page of the admin's Analytics section, for the dashboard's "Analytics
// highlights" (analytics section, PR 1). Each is the same number, with the same minimums, as the
// full card of its page.

/** Seller orders shipped by their promise ÷ shipped, against the period before. */
export interface OnTimeHighlight {
  readonly shipped: number;
  /** Basis points; null with nothing shipped. */
  readonly rateBp: number | null;
  readonly previousRateBp: number | null;
  /** Basis points of difference; `na` below five shipped in the period before. */
  readonly change: Delta;
}

type Shipped = { readonly ordersShipped: number; readonly onTimeRateBp: number | null };

export const onTimeHighlightOf = (now: Shipped, before: Shipped): OnTimeHighlight => ({
  shipped: now.ordersShipped,
  rateBp: now.onTimeRateBp,
  previousRateBp: before.onTimeRateBp,
  change: rateDelta(now.onTimeRateBp, before.onTimeRateBp, before.ordersShipped >= MIN_COUNT_BASE),
});

/** Sellers with at least one paid seller order, against the period before. */
export interface ActiveSellersHighlight {
  readonly sellers: number;
  readonly previousSellers: number;
  /** `na` below five sellers in the period before. */
  readonly change: Delta;
}

export const activeSellersHighlightOf = (
  sellers: number,
  previousSellers: number,
): ActiveSellersHighlight => ({
  sellers,
  previousSellers,
  change: delta(sellers, previousSellers, MIN_COUNT_BASE),
});

/**
 * Of the customers who viewed a product, how many paid: the last step of the shopping funnel ÷ its
 * first, held back exactly where the funnel holds its steps back.
 */
export type ViewersWhoPaidHighlight =
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'available';
      /** Basis points; null when fewer than {@link MIN_FUNNEL_GROUP} paid. */
      readonly rateBp: number | null;
      readonly previousRateBp: number | null;
      readonly change: Delta;
    };

export function viewersWhoPaidOf(
  current: readonly EngagementDay[],
  previous: readonly EngagementDay[],
): ViewersWhoPaidHighlight {
  const rate = (days: readonly EngagementDay[]): number | null | 'too-few' => {
    const { viewed, paid } = engagementTotalsOf(days);
    if (viewed < MIN_FUNNEL_BASE) return 'too-few';
    return paid < MIN_FUNNEL_GROUP ? null : ratioBp(paid, viewed);
  };
  const rateBp = rate(current);
  if (rateBp === 'too-few') return { status: 'not-enough-data', minimum: MIN_FUNNEL_BASE };
  const before = rate(previous);
  const previousRateBp = before === 'too-few' ? null : before;
  return {
    status: 'available',
    rateBp,
    previousRateBp,
    change: rateDelta(rateBp, previousRateBp, true),
  };
}

/** Goods sold (gross, with GST) and the seller orders they were in, counted once per category. */
export interface CategorySales {
  readonly salesAmount: bigint;
  readonly orders: number;
}

/**
 * The category with the most goods sold and its share of every category's sales, with the share
 * the SAME category had in the period before. Below five orders it is held back, as its card is.
 */
export type TopCategoryHighlight =
  | { readonly status: 'not-enough-data'; readonly orders: number; readonly minimum: number }
  | {
      readonly status: 'available';
      /** May be the nil UUID: goods whose category could not be read. */
      readonly categoryId: string;
      readonly salesWithTax: bigint;
      readonly shareBp: number;
      /** Null below five orders in the period before. */
      readonly previousShareBp: number | null;
      readonly change: Delta;
    };

export function topCategoryHighlightOf(
  top: { readonly categoryId: string; readonly salesAmount: bigint } | null,
  total: CategorySales,
  previousOfTop: CategorySales,
  previousTotal: CategorySales,
): TopCategoryHighlight {
  const shareBp = top === null ? null : ratioBp(top.salesAmount, total.salesAmount);
  if (top === null || shareBp === null || total.orders < MIN_COUNT_BASE) {
    return { status: 'not-enough-data', orders: total.orders, minimum: MIN_COUNT_BASE };
  }
  const previousShareBp =
    previousTotal.orders < MIN_COUNT_BASE
      ? null
      : ratioBp(previousOfTop.salesAmount, previousTotal.salesAmount);
  return {
    status: 'available',
    categoryId: top.categoryId,
    salesWithTax: top.salesAmount,
    shareBp,
    previousShareBp,
    change: rateDelta(shareBp, previousShareBp, true),
  };
}

/** The paid seller orders of a range and the instants it covers: the dispute rate's denominator. */
export interface PaidOrdersOfRange {
  readonly window: InstantWindow;
  readonly paid: number;
}
