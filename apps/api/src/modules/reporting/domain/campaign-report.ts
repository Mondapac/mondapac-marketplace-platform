import type { Temporal } from '@mondapac/shared-kernel';
import { averageMinor, MIN_COUNT_BASE } from './admin-kpi';
import {
  coverageOf,
  marketGateOf,
  isEnough,
  type CoverageGroup,
  type NetRevenueCoverage,
  type NetRevenueHistory,
  type Withheld,
} from './net-revenue-figure';
import type { LedgerReadiness } from './ledger';

// The results of one marketing campaign (marketing plan PR 4.4). An order is the campaign's when
// one of its links or partner codes brought it, or when it took one of the campaign's discounts
// while the campaign ran. An order counts once. Pure.

/** What brought an order: a link or a partner code of the campaign, by its id. */
export interface CampaignOrderSource {
  readonly kind: 'link' | 'partner';
  readonly id: string;
}

/** One discount of the campaign on one seller order, or on an order whose seller is not known. */
export interface CampaignDiscountUse {
  readonly orderId: string;
  readonly sellerOrderId: string | null;
  readonly confirmedAt: Temporal.Instant;
  /** The order was cancelled after its payment: the whole discount was given back. */
  readonly released: boolean;
  /** Who paid, less what refunds gave back. */
  readonly platformShare: bigint;
  readonly sellerShare: bigint;
}

/** One paid seller order of an order of the campaign. */
export interface CampaignSellerOrder {
  readonly orderId: string;
  readonly sellerOrderId: string;
  /** Goods after discounts, with tax, as GMV counts them. */
  readonly goods: bigint;
  /** The tax in `goods`: GMV of net revenue is without it. */
  readonly goodsTax: bigint;
  /** The goods of its refunds, with tax. */
  readonly refundedGoods: bigint;
  readonly cancelled: boolean;
  /** Whether the order was the buyer's first; null when that was not recorded. */
  readonly buyerFirstOrder: boolean | null;
}

/** The orders of a campaign, chosen before their seller orders are read. */
export interface CampaignOrders {
  readonly sources: ReadonlyMap<string, CampaignOrderSource>;
  /** The campaign's discounts on its orders. */
  readonly uses: readonly CampaignDiscountUse[];
  readonly orderIds: readonly string[];
}

/**
 * The orders of the campaign: the sourced ones and those that took a discount of it in
 * `[startsAt, endsAt)`. Its discount on a sourced order counts whenever the order was paid.
 */
export function campaignOrdersOf(
  time: { readonly startsAt: Temporal.Instant; readonly endsAt: Temporal.Instant },
  sources: ReadonlyMap<string, CampaignOrderSource>,
  uses: readonly CampaignDiscountUse[],
): CampaignOrders {
  const from = time.startsAt.epochNanoseconds;
  const to = time.endsAt.epochNanoseconds;
  const own = uses.filter(({ orderId, confirmedAt: { epochNanoseconds: at } }) => {
    return sources.has(orderId) || (at >= from && at < to);
  });
  const orderIds = [...new Set([...sources.keys(), ...own.map((use) => use.orderId)])];
  return { sources, uses: own, orderIds };
}

/**
 * The first orders a friend's invite brought, among `invited`: the invite comes before a link, so
 * such an order is not the campaign's. One whose flag is not known (unpaid, or not recorded) stays
 * with its link.
 */
export function firstOrdersOf(
  invited: ReadonlySet<string>,
  sellerOrders: readonly Pick<CampaignSellerOrder, 'orderId' | 'buyerFirstOrder'>[],
): ReadonlySet<string> {
  return new Set(
    sellerOrders
      .filter((one) => one.buyerFirstOrder === true && invited.has(one.orderId))
      .map((one) => one.orderId),
  );
}

/**
 * {@link campaignOrdersOf} without the links of `taken`. An order that also took a discount of the
 * campaign while it ran stays as one with a discount only.
 */
export function withoutLinksOf(
  time: Parameters<typeof campaignOrdersOf>[0],
  orders: CampaignOrders,
  taken: ReadonlySet<string>,
): CampaignOrders {
  if (taken.size === 0) return orders;
  const sources = new Map([...orders.sources].filter(([orderId]) => !taken.has(orderId)));
  return campaignOrdersOf(time, sources, orders.uses);
}

/** New and returning buyers of the kept orders; held back together when either is 1 to 4. */
export type CampaignBuyers =
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'available';
      readonly newBuyers: number;
      readonly repeatOrders: number;
      /** Paid before it was recorded whether the order was the buyer's first. */
      readonly unknownOrders: number;
    };

/** What one link or partner code brought; `orders` null is held back, with the sales. */
export interface CampaignSourceResult extends CampaignOrderSource {
  readonly orders: number | null;
  readonly sales: bigint | null;
}

export interface CampaignResults {
  /** The orders that were kept, each once. */
  readonly orders: number;
  /** Orders of the campaign that count in nothing but the cost. */
  readonly leftOut: {
    readonly cancelled: number;
    /** All their goods were refunded. */
    readonly refunded: number;
    /** Not paid, or paid a moment ago and not read yet. */
    readonly waiting: number;
  };
  /**
   * The kept orders by what brought them. Null is held back: 1 to 4, or a larger one that would tell
   * a figure of 1 to 4 beside the total.
   */
  readonly bySource: {
    readonly links: number | null;
    readonly partners: number | null;
    /** They took a discount of the campaign and came from none of its links or codes. */
    readonly discountOnly: number | null;
  };
  /** Only the links and codes that brought an order. */
  readonly sources: readonly CampaignSourceResult[];
  readonly figures:
    | { readonly status: 'not-enough-data'; readonly minimum: number }
    | {
        readonly status: 'available';
        /** Goods with tax less refunded goods. */
        readonly sales: bigint;
        /** The seller order of some discounts is not known, so its goods are missing. */
        readonly salesIncomplete: boolean;
        /** `sales` ÷ the kept orders. */
        readonly averageOrder: bigint;
        readonly buyers: CampaignBuyers;
        /** What the campaign's discounts cost, by payer. */
        readonly cost: { readonly platform: bigint; readonly sellers: bigint };
      };
}

const heldBack = (count: number): number | null =>
  count > 0 && count < MIN_COUNT_BASE ? null : count;

/**
 * The parts of a total that may be shown. A part of 1 to 4 is held back; when all that is held back
 * is itself 1 to 4 the total less the shown parts would tell it, so the smallest other part is held
 * back too.
 */
export function shownParts<Key>(parts: ReadonlyMap<Key, number>): ReadonlyMap<Key, number | null> {
  const hidden = new Set([...parts.keys()].filter((key) => heldBack(parts.get(key)!) === null));
  const sum = [...hidden].reduce((total, key) => total + parts.get(key)!, 0);
  if (heldBack(sum) === null) {
    const [smallest] = [...parts]
      .filter(([key, count]) => count > 0 && !hidden.has(key))
      .sort(([, a], [, b]) => a - b);
    if (smallest !== undefined) hidden.add(smallest[0]);
  }
  return new Map([...parts].map(([key, count]) => [key, hidden.has(key) ? null : count]));
}

/** Every good was given back; a free order (no goods to pay) is not a refunded one. */
const allRefunded = (one: CampaignSellerOrder): boolean =>
  one.refundedGoods > 0n && one.refundedGoods >= one.goods;

export const isKept = (one: CampaignSellerOrder): boolean => !one.cancelled && !allRefunded(one);

export function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [row]);
    else group.push(row);
  }
  return groups;
}

interface KeptOrder {
  readonly source: CampaignOrderSource | null;
  readonly sales: bigint;
  readonly salesIncomplete: boolean;
  readonly first: boolean | null;
}

/**
 * One order, or why it does not count. A sourced order brings every seller order of it; one with
 * only a discount brings the seller orders the discount was on, as a discount's sales are counted
 * everywhere else.
 */
function orderOf(
  source: CampaignOrderSource | null,
  uses: readonly CampaignDiscountUse[],
  sellerOrders: readonly CampaignSellerOrder[],
): KeptOrder | keyof CampaignResults['leftOut'] {
  if (sellerOrders.length === 0) return 'waiting';
  const unknown = uses.some((use) => use.sellerOrderId === null);
  const discounted = new Set(uses.map((use) => use.sellerOrderId));
  const own =
    source !== null || unknown
      ? sellerOrders
      : sellerOrders.filter((one) => discounted.has(one.sellerOrderId));
  const kept = own.filter(isKept);
  if (kept.length === 0) return own.some(allRefunded) ? 'refunded' : 'cancelled';
  const counted = source === null ? kept.filter((one) => discounted.has(one.sellerOrderId)) : kept;
  const flags = sellerOrders.map((one) => one.buyerFirstOrder);
  return {
    source,
    sales: counted.reduce((sum, one) => sum + one.goods - one.refundedGoods, 0n),
    salesIncomplete: source === null && unknown,
    first: flags.includes(true) ? true : flags.includes(false) ? false : null,
  };
}

function buyersOf(kept: readonly KeptOrder[]): CampaignBuyers {
  const countOf = (first: boolean | null) => kept.filter((one) => one.first === first).length;
  const newBuyers = countOf(true);
  const repeatOrders = countOf(false);
  return heldBack(newBuyers) === null || heldBack(repeatOrders) === null
    ? { status: 'not-enough-data', minimum: MIN_COUNT_BASE }
    : { status: 'available', newBuyers, repeatOrders, unknownOrders: countOf(null) };
}

/** The results of the campaign's orders. `sellerOrders` holds the paid ones of `orders.orderIds`. */
export function campaignResultsOf(
  orders: CampaignOrders,
  sellerOrders: readonly CampaignSellerOrder[],
): CampaignResults {
  const usesOf = groupBy(orders.uses, (use) => use.orderId);
  const sellerOrdersOf = groupBy(sellerOrders, (one) => one.orderId);
  const leftOut = { cancelled: 0, refunded: 0, waiting: 0 };
  const kept: KeptOrder[] = [];
  for (const orderId of orders.orderIds) {
    const order = orderOf(
      orders.sources.get(orderId) ?? null,
      usesOf.get(orderId) ?? [],
      sellerOrdersOf.get(orderId) ?? [],
    );
    if (typeof order === 'string') leftOut[order] += 1;
    else kept.push(order);
  }
  const salesOf = (rows: readonly KeptOrder[]) => rows.reduce((sum, one) => sum + one.sales, 0n);
  const sourced = groupBy(
    kept.filter((one) => one.source !== null),
    (one) => `${one.source!.kind}:${one.source!.id}`,
  );
  const bySource = shownParts(
    new Map(
      (['link', 'partner', null] as const).map((kind) => [
        kind,
        kept.filter((one) => (one.source?.kind ?? null) === kind).length,
      ]),
    ),
  );
  // The links and codes of a kind that is held back would add up to it, so they are too.
  const ofSource = (['link', 'partner'] as const).flatMap((kind) => {
    const own = [...sourced.values()].filter((rows) => rows[0]!.source!.kind === kind);
    const shown = shownParts(new Map(own.map((rows) => [rows, rows.length])));
    return own.map((rows): CampaignSourceResult => {
      const count = bySource.get(kind) === null ? null : shown.get(rows)!;
      return { ...rows[0]!.source!, orders: count, sales: count === null ? null : salesOf(rows) };
    });
  });
  const sales = salesOf(kept);
  const averageOrder = averageMinor(sales, kept.length);
  const live = orders.uses.filter((use) => !use.released);
  return {
    orders: kept.length,
    leftOut,
    bySource: {
      links: bySource.get('link')!,
      partners: bySource.get('partner')!,
      discountOnly: bySource.get(null)!,
    },
    sources: ofSource,
    figures:
      kept.length < MIN_COUNT_BASE || averageOrder === null
        ? { status: 'not-enough-data', minimum: MIN_COUNT_BASE }
        : {
            status: 'available',
            sales,
            salesIncomplete: kept.some((one) => one.salesIncomplete),
            averageOrder,
            buyers: buyersOf(kept),
            cost: {
              platform: live.reduce((sum, use) => sum + use.platformShare, 0n),
              sellers: live.reduce((sum, use) => sum + use.sellerShare, 0n),
            },
          },
  };
}

/** The campaign's orders with one net revenue status. */
export interface CampaignNetGroup extends CoverageGroup {
  /** The sum of the orders' own net revenue; 0 unless `counted`. */
  readonly net: bigint;
}

/** What the campaign's orders left Mondapac, whole or withheld with its reason. */
export type CampaignMargin = { readonly coverage: NetRevenueCoverage } & (
  | { readonly status: 'withheld'; readonly reason: Withheld['reason'] }
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'complete';
      /** Net revenue of the counted orders, before GST; below 0 when they cost more. */
      readonly net: bigint;
      /** `net` ÷ the counted orders. */
      readonly perOrder: bigint;
    }
);

/** Half away from zero, the same size on both sides of it. */
const averageOf = (sum: bigint, count: bigint): bigint =>
  sum < 0n ? -averageOf(-sum, count) : (sum * 2n + count) / (count * 2n);

/**
 * Net revenue of the paid orders of the campaign, the cancelled and refunded ones among them: they
 * cost money too. An order brings all of itself, not only the part a discount was on. Credits given
 * without an order belong to no campaign, so their history holds nothing back here. `sellerOrders`
 * are the same orders as they were paid: they tell the GMV of those without a net revenue row.
 */
export function campaignMarginOf(
  groups: readonly CampaignNetGroup[],
  sellerOrders: readonly Pick<CampaignSellerOrder, 'goods' | 'goodsTax'>[],
  history: Pick<NetRevenueHistory, 'orders'>,
  readiness: LedgerReadiness,
): CampaignMargin {
  const coverage = coverageOf(groups);
  const read = { finished: true, failedFacts: 0 };
  const gate = marketGateOf(
    { orders: history.orders, referralCredits: read, adminCredits: read, pointsCredits: read },
    readiness,
  );
  if (gate !== null) return { coverage, status: 'withheld', reason: gate.reason };
  const { orders, counted } = coverage;
  if (orders < MIN_COUNT_BASE) {
    return { coverage, status: 'not-enough-data', minimum: MIN_COUNT_BASE };
  }
  const inside = groups.filter((group) => group.status === 'counted');
  const salesGmv = sellerOrders.reduce((sum, one) => sum + one.goods - one.goodsTax, 0n);
  if (counted < MIN_COUNT_BASE || !isEnough({ groups, salesGmv }, inside)) {
    return { coverage, status: 'withheld', reason: 'too-few-orders' };
  }
  const net = inside.reduce((sum, group) => sum + group.net, 0n);
  return { coverage, status: 'complete', net, perOrder: averageOf(net, BigInt(counted)) };
}
