import { MIN_COUNT_BASE, ratioBp } from './admin-kpi';
import { groupBy, isKept, shownParts, type CampaignSellerOrder } from './campaign-report';

// Sales by campaign link (marketing plan PR 4.5): what the links, partner codes and friends' invites
// brought in a period. Every order has one source, so the rows add up to the total; the results of
// campaigns do not, for one order can be in two of them. Pure.

/** The links shown by name; the rest are one row. */
export const TOP_LINKS = 5;

/** What marketing knows of an order: its link or code, and whether a friend's invite brought it. */
export interface OrderOrigin {
  readonly orderId: string;
  /** A link by its id, any partner's code, or null: nothing but a friend's invite. */
  readonly source:
    { readonly kind: 'link'; readonly id: string } | { readonly kind: 'code' } | null;
  /** On the buyer's first order the invite is the source in place of `source`. */
  readonly friendIfFirst: boolean;
}

/** A row of the card. Null figures are held back, together. */
export interface LinkSalesRow {
  readonly source:
    | { readonly kind: 'link'; readonly id: string }
    | { readonly kind: 'other-links' | 'partner-codes' | 'friend-invites' };
  readonly orders: number | null;
  readonly sales: bigint | null;
}

export type CampaignLinkSales =
  | {
      readonly status: 'not-enough-data';
      /** No order at all; else 1 to 4, and how many is not told. */
      readonly none: boolean;
      readonly minimum: number;
    }
  | {
      readonly status: 'available';
      readonly orders: number;
      /** Goods with tax less refunded goods, as in the results of a campaign. */
      readonly sales: bigint;
      /** `sales` ÷ the period's GMV, basis points; null with no GMV. */
      readonly gmvShareBp: number | null;
      /** Links by their sales, then the rest; a source that brought no order has no row. */
      readonly rows: readonly LinkSalesRow[];
    };

interface SourcedOrder {
  /** `link:<id>`, `code` or `friend`. */
  readonly key: string;
  readonly sales: bigint;
}

const LINK = 'link:';

/** The one source of a paid order; null: a friend's invite on an order that was not the first. */
function keyOf(origin: OrderOrigin, sellerOrders: readonly CampaignSellerOrder[]): string | null {
  if (origin.friendIfFirst && sellerOrders.some((one) => one.buyerFirstOrder === true)) {
    return 'friend';
  }
  if (origin.source === null) return null;
  return origin.source.kind === 'code' ? 'code' : `${LINK}${origin.source.id}`;
}

const salesOf = (orders: readonly SourcedOrder[]): bigint =>
  orders.reduce((sum, one) => sum + one.sales, 0n);

const bySales = (a: readonly SourcedOrder[], b: readonly SourcedOrder[]): number => {
  const [left, right] = [salesOf(a), salesOf(b)];
  if (left !== right) return left < right ? 1 : -1;
  // The same order on every read.
  return a[0]!.key < b[0]!.key ? -1 : 1;
};

type Row = readonly [LinkSalesRow['source'], readonly SourcedOrder[], number | null];

/**
 * The rows with the counts that may be shown. A named link says "five or more" even without its
 * count, which could tell the row held back beside it: such a link goes to the other links instead.
 */
function shownRowsOf(
  links: readonly (readonly SourcedOrder[])[],
  named: readonly (readonly SourcedOrder[])[],
  groups: ReadonlyMap<string, readonly SourcedOrder[]>,
): readonly Row[] {
  const parts = [
    ...named.map(
      (orders) => [{ kind: 'link', id: orders[0]!.key.slice(LINK.length) }, orders] as const,
    ),
    [{ kind: 'other-links' }, links.filter((orders) => !named.includes(orders)).flat()] as const,
    [{ kind: 'partner-codes' }, groups.get('code') ?? []] as const,
    [{ kind: 'friend-invites' }, groups.get('friend') ?? []] as const,
  ];
  const shown = shownParts(new Map(parts.map(([, orders]) => [orders, orders.length])));
  const tellable = named.filter((orders) => shown.get(orders) !== null);
  if (tellable.length < named.length) return shownRowsOf(links, tellable, groups);
  return parts.map(([source, orders]) => [source, orders, shown.get(orders)!]);
}

/**
 * The orders by their one source. `sellerOrders` holds those of `origins` that were paid in the
 * period; cancelled and wholly refunded ones do not count, as in the results of a campaign. A link
 * of 1 to 4 orders is never named: it is part of the other links.
 */
export function campaignLinkSalesOf(
  origins: readonly OrderOrigin[],
  sellerOrders: readonly CampaignSellerOrder[],
  gmv: bigint,
): CampaignLinkSales {
  const sellerOrdersOf = groupBy(sellerOrders, (one) => one.orderId);
  const kept = origins.flatMap((origin): readonly SourcedOrder[] => {
    const own = sellerOrdersOf.get(origin.orderId) ?? [];
    const key = keyOf(origin, own);
    const counted = own.filter(isKept);
    if (key === null || counted.length === 0) return [];
    return [{ key, sales: counted.reduce((sum, one) => sum + one.goods - one.refundedGoods, 0n) }];
  });
  if (kept.length < MIN_COUNT_BASE) {
    return { status: 'not-enough-data', none: kept.length === 0, minimum: MIN_COUNT_BASE };
  }
  const groups = groupBy(kept, (one) => one.key);
  const links = [...groups.values()].filter(([one]) => one!.key.startsWith(LINK));
  const named = links
    .filter((orders) => orders.length >= MIN_COUNT_BASE)
    .sort(bySales)
    .slice(0, TOP_LINKS);
  const parts = shownRowsOf(links, named, groups);
  const sales = salesOf(kept);
  return {
    status: 'available',
    orders: kept.length,
    sales,
    gmvShareBp: ratioBp(sales, gmv),
    rows: parts
      .filter(([, orders]) => orders.length > 0)
      .map(([source, orders, count]) => ({
        source,
        orders: count,
        sales: count === null ? null : salesOf(orders),
      })),
  };
}
