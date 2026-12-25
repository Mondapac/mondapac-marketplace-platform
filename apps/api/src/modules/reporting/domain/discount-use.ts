import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { DiscountKind } from './discount-cost';

/** Who pays for a discount, in minor units. */
export interface PayerShares {
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

/** One discount a paid order took, as promotions reports it. */
export interface DiscountUseSource extends PayerShares {
  readonly orderId: Id<'Order'>;
  readonly key: string;
  readonly kind: DiscountKind;
  readonly ownerSellerId: Id<'Seller'> | null;
  readonly onDelivery: boolean;
  readonly currency: string;
  readonly amount: bigint;
  readonly confirmedAt: Temporal.Instant;
  /** The order was cancelled after its payment. */
  readonly released: boolean;
  /** Null: not recorded, so not known. */
  readonly sellers:
    | readonly (PayerShares & {
        readonly sellerId: Id<'Seller'>;
        readonly onDelivery: boolean;
        readonly amount: bigint;
      })[]
    | null;
}

/** One seller order of the order, as ordering reports its goods discounts. */
export interface DiscountedSellerOrder {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly goodsAmount: bigint;
  readonly discount: PayerShares;
  /** The part of `discount` given back with the refunds the seller bears. */
  readonly returned: PayerShares;
}

/** Every discount of one order and its seller orders. */
export interface DiscountedOrder {
  readonly orderId: Id<'Order'>;
  readonly uses: readonly DiscountUseSource[];
  readonly sellerOrders: readonly DiscountedSellerOrder[];
}

/** One row of `reporting.discount_uses`: a discount on a seller order, or on an order in all. */
export interface DiscountUseRow extends PayerShares {
  readonly discountKey: string;
  readonly partId: string;
  readonly orderId: Id<'Order'>;
  /** Null when the seller orders the discount fell on are not known. */
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly sellerId: Id<'Seller'> | null;
  readonly kind: DiscountKind;
  readonly currency: string;
  readonly confirmedAt: Temporal.Instant;
  readonly onDelivery: boolean;
  readonly orderMark: 0 | 1;
  readonly useMark: 0 | 1;
  readonly amount: bigint;
  readonly salesAmount: bigint | null;
  readonly released: boolean;
  readonly returnedSellerShare: bigint;
  readonly returnedPlatformShare: bigint;
}

/**
 * `total` divided over `weights` in whole minor units that add up to it: each part floored, then the
 * units left go to the largest remainders (ties: the earlier one). No part passes its weight, so a
 * total above their sum is cut to it.
 */
export function spread(total: bigint, weights: readonly bigint[]): bigint[] {
  const sum = weights.reduce((all, weight) => all + weight, 0n);
  if (sum <= 0n || total <= 0n) return weights.map(() => 0n);
  const shared = total < sum ? total : sum;
  const parts = weights.map((weight, index) => ({
    index,
    floor: (shared * weight) / sum,
    remainder: (shared * weight) % sum,
  }));
  let left = shared - parts.reduce((all, part) => all + part.floor, 0n);
  const result = parts.map((part) => part.floor);
  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const { index } of byRemainder) {
    if (left === 0n) break;
    result[index] = (result[index] ?? 0n) + 1n;
    left -= 1n;
  }
  return result;
}

interface Part extends PayerShares {
  readonly use: DiscountUseSource;
  readonly at: DiscountedSellerOrder | null;
  readonly onDelivery: boolean;
  readonly amount: bigint;
  readonly returned: { sellerShare: bigint; platformShare: bigint };
}

const partOf = (
  use: DiscountUseSource,
  at: DiscountedSellerOrder | null,
  shares: PayerShares & { readonly amount: bigint; readonly onDelivery: boolean },
): Part => ({
  use,
  at,
  onDelivery: shares.onDelivery,
  amount: shares.amount,
  sellerShare: shares.sellerShare,
  platformShare: shares.platformShare,
  returned: { sellerShare: 0n, platformShare: 0n },
});

/**
 * The seller orders one use fell on. Without promotions' own record only what is certain is told: a
 * seller's own promotion is on that seller's order, and an order of one seller has one place to be.
 * Anything else stays one row of the whole order.
 */
function partsOf(use: DiscountUseSource, order: DiscountedOrder): Part[] {
  const orderOf = (sellerId: Id<'Seller'>): DiscountedSellerOrder => {
    const found = order.sellerOrders.find((one) => one.sellerId === sellerId);
    if (found === undefined) throw new RangeError('a discount of a seller not in its order');
    return found;
  };
  if (use.sellers !== null) {
    const parts = use.sellers.map((one) => partOf(use, orderOf(one.sellerId), one));
    if (parts.reduce((sum, part) => sum + part.amount, 0n) !== use.amount) {
      throw new RangeError('the parts of a discount do not add up to it');
    }
    return parts;
  }
  if (use.ownerSellerId !== null) return [partOf(use, orderOf(use.ownerSellerId), use)];
  const only = order.sellerOrders.length === 1 ? order.sellerOrders[0] : undefined;
  return [partOf(use, only ?? null, use)];
}

/**
 * Spreads what the refunds gave back over the discounts that were on the goods, for one payer at a
 * time: ordering keeps one discount per line, all promotions together, so between two discounts of
 * one payer the split follows their size. What falls on the discounts whose seller order is not
 * known goes to those rows. The sum is ordering's to the last unit.
 */
function giveBack(
  payer: 'sellerShare' | 'platformShare',
  order: DiscountedOrder,
  goods: readonly Part[],
): void {
  const unknown = goods.filter((part) => part.at === null);
  let pool = 0n;
  for (const sellerOrder of order.sellerOrders) {
    const known = goods.filter((part) => part.at?.sellerOrderId === sellerOrder.sellerOrderId);
    const taken = known.reduce((sum, part) => sum + part[payer], 0n);
    const rest = sellerOrder.discount[payer] - taken;
    const shares = spread(sellerOrder.returned[payer], [
      ...known.map((part) => part[payer]),
      unknown.length > 0 && rest > 0n ? rest : 0n,
    ]);
    known.forEach((part, index) => {
      part.returned[payer] = shares[index] ?? 0n;
    });
    pool += shares[known.length] ?? 0n;
  }
  const shares = spread(
    pool,
    unknown.map((part) => part[payer]),
  );
  unknown.forEach((part, index) => {
    part.returned[payer] = shares[index] ?? 0n;
  });
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The rows of one order's discounts (marketing plan PR 0.8), by discount then seller order. A
 * cancelled order gives each discount back whole through `released`, so its refunds add nothing;
 * a refund of goods never gives a delivery discount back. Throws a RangeError on facts that do not
 * fit each other: the order is then logged and left out, never guessed.
 */
export function discountUseRowsOf(order: DiscountedOrder): DiscountUseRow[] {
  const parts = order.uses.flatMap((use) => partsOf(use, order));
  const goods = parts.filter((part) => !part.onDelivery && !part.use.released);
  giveBack('sellerShare', order, goods);
  giveBack('platformShare', order, goods);
  const rows = parts.map((part) => ({ part, id: part.at?.sellerOrderId ?? part.use.orderId }));
  rows.sort((a, b) => compare(a.part.use.key, b.part.use.key) || compare(a.id, b.id));
  return rows.map(({ part, id }, index) => {
    const { use, at } = part;
    if (part.sellerShare + part.platformShare !== part.amount) {
      throw new RangeError('the shares of a discount do not add up to it');
    }
    return {
      discountKey: use.key,
      partId: id,
      orderId: use.orderId,
      sellerOrderId: at?.sellerOrderId ?? null,
      sellerId: at?.sellerId ?? null,
      kind: use.kind,
      currency: use.currency,
      confirmedAt: use.confirmedAt,
      onDelivery: part.onDelivery,
      orderMark: index === 0 ? 1 : 0,
      useMark: index === 0 || rows[index - 1]?.part.use.key !== use.key ? 1 : 0,
      amount: part.amount,
      sellerShare: part.sellerShare,
      platformShare: part.platformShare,
      salesAmount: at?.goodsAmount ?? null,
      released: use.released,
      returnedSellerShare: part.returned.sellerShare,
      returnedPlatformShare: part.returned.platformShare,
    };
  });
}
