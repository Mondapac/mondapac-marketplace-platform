import type { Id, Temporal } from '@mondapac/shared-kernel';

// Points of a purchase (marketing plan section 10; R19). Rounded once, down, for the whole order and
// then split over its parts; a refund takes the same share back. All whole numbers.

/** One seller's part of an order as paid. */
export interface PaidPart {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The goods after discounts, tax included. */
  readonly goods: bigint;
  /** Goods and delivery, as the buyer paid it. */
  readonly total: bigint;
  /** How much of `total` was paid with store credit. */
  readonly credit: bigint;
}

const ceilDiv = (value: bigint, by: bigint): bigint => (value + by - 1n) / by;

/** The goods not paid with store credit; the credit counts against goods and delivery alike. */
export function earningOf({ goods, total, credit }: Omit<PaidPart, 'sellerOrderId'>): bigint {
  if (goods <= 0n || total <= 0n) return 0n;
  const earning = goods - ceilDiv(credit * goods, total);
  return earning > 0n ? earning : 0n;
}

/** Splits a whole number by weights: rounded down, then one each to the largest remainders. */
function split<K extends string>(
  points: bigint,
  weights: readonly { readonly key: K; readonly weight: bigint }[],
): ReadonlyMap<K, bigint> {
  const total = weights.reduce((sum, { weight }) => sum + weight, 0n);
  if (total === 0n) return new Map(weights.map(({ key }) => [key, 0n]));
  const shares = weights.map(({ key, weight }) => ({
    key,
    share: (points * weight) / total,
    rest: (points * weight) % total,
  }));
  let left = points - shares.reduce((sum, { share }) => sum + share, 0n);
  shares.sort((a, b) => (a.rest === b.rest ? (a.key < b.key ? -1 : 1) : a.rest > b.rest ? -1 : 1));
  return new Map(
    shares.map(({ key, share }) => {
      const extra = left > 0n ? 1n : 0n;
      left -= extra;
      return [key, share + extra];
    }),
  );
}

/** The points of each part of an order, at `rate` hundredths of a point per major unit. */
export function pointsOfOrder(
  parts: readonly PaidPart[],
  rate: number,
  minorUnitsPerMajor: bigint,
): ReadonlyMap<Id<'SellerOrder'>, bigint> {
  const sum = (pick: (part: PaidPart) => bigint) =>
    parts.reduce((total, part) => total + pick(part), 0n);
  const earning = earningOf({
    goods: sum((part) => part.goods),
    total: sum((part) => part.total),
    credit: sum((part) => part.credit),
  });
  const points = (earning * BigInt(rate)) / (100n * minorUnitsPerMajor);
  return split(
    points,
    parts.map((part) => ({ key: part.sellerOrderId, weight: earningOf(part) })),
  );
}

/** What is left of the points of a part after its refunds so far: the unrefunded share, down. */
export function keptPoints(given: bigint, goods: bigint, refundedGoods: bigint): bigint {
  const refunded = refundedGoods < 0n ? 0n : refundedGoods > goods ? goods : refundedGoods;
  return (given * (goods - refunded)) / goods;
}

export type OrderPointsState = 'WAITING' | 'FINAL' | 'ENDED';

/** The rate a part's points were given at; on the part and on every ledger row of it. */
export interface GivenAt {
  readonly programVersion: number;
  readonly plan: { readonly id: Id<'MembershipPlan'>; readonly key: string } | null;
  readonly rate: number;
}

/** The points of one part of an order. */
export interface OrderPoints extends GivenAt {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly accountId: Id<'Account'>;
  readonly currency: string;
  readonly goods: bigint;
  readonly given: bigint;
  readonly reversed: bigint;
  readonly state: OrderPointsState;
  /** Where and in which Market month it was bought; null on a part from before PR 6.5. */
  readonly shop: { readonly sellerId: Id<'Seller'>; readonly month: string } | null;
  /** Set while WAITING. */
  readonly checkAt: Temporal.Instant | null;
  readonly placedAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
}
