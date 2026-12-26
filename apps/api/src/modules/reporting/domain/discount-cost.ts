import { MIN_COUNT_BASE, MIN_MONEY_BASE, ratioBp } from './admin-kpi';
import { delta, type Delta } from './period';

/** The kinds of discount as they are stored (promotions' kinds, lower-case). */
export const DISCOUNT_KINDS = ['promotion', 'first-order', 'free-shipping'] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

/**
 * The rows the cost is split in (marketing plan PR 1.6). `coupon` is a promotion used with a code or
 * a coupon; `promotion` is then the other promotions, so each cent is in one row. `points-reward` (PR
 * 6.3) is what buyers took with points: coupons when used, taken out of `coupon`, and store credit when
 * given. `seller-referral` (PR 3.6) is no discount: it is commission Mondapac did not take from a shop.
 */
export const COST_KINDS = [
  ...DISCOUNT_KINDS,
  'coupon',
  'points-reward',
  'seller-referral',
] as const;
export type CostKind = (typeof COST_KINDS)[number];

/** Money of a discount in minor units: the whole and who funded it. */
export interface DiscountAmounts {
  readonly amount: bigint;
  readonly platformShare: bigint;
  readonly sellerShare: bigint;
}

/** The part of the kind `promotion` that came with a code or a coupon, those of points left out. */
export interface CodeTotals extends DiscountAmounts {
  readonly uses: number;
  /** Of `uses`, those of a code anybody may type; the rest are generated codes and coupons. */
  readonly publicUses: number;
}

/** The part of the kind `promotion` that came with a coupon taken with points. */
export interface PointsCouponTotals extends DiscountAmounts {
  readonly uses: number;
}

/** Store credits given for points in a range: Mondapac's cost the day they are given. */
export interface CreditTotals {
  readonly count: number;
  readonly amount: bigint;
}

/** What a range cost beside the discounts of its orders. */
export interface OtherCosts {
  readonly rewards: RewardTotals;
  readonly pointsCredits: CreditTotals;
}

/** Commission rewards of the seller orders paid in a range, less what refunds gave back of them. */
export interface RewardTotals {
  /** False: the Market gives none now; without past cost the row is then left out (C8). */
  readonly allowed: boolean;
  readonly orders: number;
  readonly uses: number;
  readonly amount: bigint;
}

/** What one promotion's discounts that still stand came to. */
export interface PromotionTotals extends DiscountAmounts {
  readonly key: string;
  readonly uses: number;
}

/** How a promotion is used, as promotions tells it: a public code, codes made one by one, or points. */
export type CodeKind = 'public' | 'generated' | 'points';

const NOTHING: DiscountAmounts = { amount: 0n, platformShare: 0n, sellerShare: 0n };

const plus = (a: DiscountAmounts, b: DiscountAmounts): DiscountAmounts => ({
  amount: a.amount + b.amount,
  platformShare: a.platformShare + b.platformShare,
  sellerShare: a.sellerShare + b.sellerShare,
});

/** Sums the promotions that are used with a code, and those taken with points apart. */
export function codeTotalsOf(
  promotions: readonly PromotionTotals[],
  kindOf: ReadonlyMap<string, CodeKind>,
): Pick<DiscountTotals, 'codes' | 'points'> {
  let codes: CodeTotals = { uses: 0, publicUses: 0, ...NOTHING };
  let points: PointsCouponTotals = { uses: 0, ...NOTHING };
  for (const row of promotions) {
    const kind = kindOf.get(row.key);
    if (kind === undefined) continue;
    if (kind === 'points') {
      points = { uses: points.uses + row.uses, ...plus(points, row) };
    } else {
      codes = {
        uses: codes.uses + row.uses,
        publicUses: codes.publicUses + (kind === 'public' ? row.uses : 0),
        ...plus(codes, row),
      };
    }
  }
  return { codes, points };
}

/**
 * The discount totals of one range of Market days (the orders whose payment was confirmed in it):
 * what still stands, per kind, and what those orders gave back since. Summed from
 * `reporting.discount_uses`, or by promotions while that table's history is still being read.
 */
export interface DiscountTotals {
  readonly kept: DiscountAmounts & { readonly orders: number };
  readonly byKind: readonly (DiscountAmounts & {
    readonly kind: DiscountKind;
    readonly uses: number;
  })[];
  /** Both inside the kind `promotion` of `byKind`, never beside it. */
  readonly codes: CodeTotals;
  readonly points: PointsCouponTotals;
  readonly released: DiscountAmounts & { readonly orders: number };
  /**
   * What refunds gave back of the orders that stand, already taken off `kept` and `byKind`. Null
   * where the totals come without it: a discount given back is then still in them.
   */
  readonly returned: { readonly orders: number; readonly amount: bigint } | null;
}

/** Below this many uses of a kind, or orders given back, the figures are held back (null). */
export const MIN_DISCOUNT_DETAIL = MIN_COUNT_BASE;

/**
 * One kind's cost. A kind used by 1 to 4 redemptions is held back (every figure null) so one
 * order's discount is not read off the card; 0 uses shows zeros.
 */
export interface DiscountKindCost {
  readonly kind: CostKind;
  /** Redemptions (an order may use several promotions); null when held back. */
  readonly uses: number | null;
  readonly amount: bigint | null;
  readonly platformShare: bigint | null;
  /**
   * The kind's share of the whole discount, basis points; the kinds' shares add up to 10000
   * (largest remainder). Null when the whole is 0 or the kind is held back.
   */
  readonly shareBp: number | null;
}

/**
 * The discount cost of the period (dashboards v2, phase 2): the discounts of the orders paid in
 * its Market days that still stand, who funded them (`platformShare` is Mondapac's cost,
 * `sellerShare` the sellers'), by kind, their share of GMV, the change against the period before,
 * and what those orders gave back since, by cancelling (`released`) and by refunds (`returned`),
 * both already left out of `amount`.
 * Commission rewards of shop referrals are in `amount` and `platformShare` too, already net of
 * refunds, and in no count of discounted orders. So are store credits given for points.
 * Below {@link MIN_COUNT_BASE} discounted orders the numbers are held back (`not-enough-data`); without
 * any such order the orders with a commission reward decide, and without those the credits;
 * a kind with 1 to 4 uses and a `released` of 1 to 4 orders are held back alone.
 * Amounts include GST, as the prices they were taken from.
 */
export type DiscountCost =
  /** `orders`: the few orders, or the few credits when no order had a cost. */
  | { readonly status: 'not-enough-data'; readonly orders: number; readonly minimum: number }
  | {
      readonly status: 'available';
      /** Orders paid in the period with at least one discount that still stands. */
      readonly orders: number;
      readonly amount: bigint;
      readonly platformShare: bigint;
      readonly sellerShare: bigint;
      /** platformShare ÷ amount, basis points; null when amount is 0. */
      readonly platformShareBp: number | null;
      /** amount ÷ the GMV of the period, basis points; null when GMV is 0. */
      readonly gmvShareBp: number | null;
      /** amount against the period before; `na` below 100.00 of the currency before. */
      readonly change: Delta;
      /** Null, and `change` is `na`: only one to four orders of the period before had a cost. */
      readonly previousAmount: bigint | null;
      /**
       * Every kind, zeros included, in {@link COST_KINDS} order; `seller-referral` only where the
       * Market gives such rewards or the period has some, `points-reward` only when it has some.
       */
      readonly byKind: readonly DiscountKindCost[];
      /** Null when 1 to 4 orders gave a discount back (held back like a kind). */
      readonly released: { readonly orders: number; readonly amount: bigint } | null;
      /**
       * What refunds gave back; null when 1 to 4 orders did (held back like a kind), and while
       * `refundsCounted` is false.
       */
      readonly returned: { readonly orders: number; readonly amount: bigint } | null;
      /** False while the older uses are being read: a refunded discount is then still in `amount`. */
      readonly refundsCounted: boolean;
    };

/**
 * Shares of `total` in basis points that add up to exactly 10000: each floored, then the points
 * left go to the largest remainders (ties: the earlier entry). Null for all when `total` is 0.
 */
export function sharesBp(amounts: readonly bigint[], total: bigint): (number | null)[] {
  if (total <= 0n) return amounts.map(() => null);
  const scaled = amounts.map((amount) => amount * 10_000n);
  const floors = scaled.map((value) => value / total);
  let left = 10_000n - floors.reduce((sum, value) => sum + value, 0n);
  const order = scaled
    .map((value, index) => ({ index, remainder: value % total }))
    .sort((a, b) =>
      a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
    );
  const shares = [...floors];
  for (const { index } of order) {
    if (left <= 0n) break;
    shares[index] = shares[index]! + 1n;
    left -= 1n;
  }
  return shares.map(Number);
}

const heldBack = (count: number): boolean => count > 0 && count < MIN_DISCOUNT_DETAIL;

function checked(totals: DiscountTotals): DiscountTotals {
  const amounts = [totals.kept, totals.released, totals.codes, totals.points, ...totals.byKind];
  for (const row of amounts) {
    if (
      row.amount < 0n ||
      row.platformShare < 0n ||
      row.sellerShare < 0n ||
      row.platformShare + row.sellerShare !== row.amount
    ) {
      throw new RangeError('discount shares do not add up');
    }
  }
  const returned = totals.returned ?? { orders: 0, amount: 0n };
  if (returned.amount < 0n) throw new RangeError('discount shares do not add up');
  if (totals.kept.orders < 0 || totals.released.orders < 0 || returned.orders < 0) {
    throw new RangeError('negative order count');
  }
  const sum = totals.byKind.reduce((total, row) => total + row.amount, 0n);
  if (sum !== totals.kept.amount) throw new RangeError('kinds do not add up to the total');
  const { codes, points } = totals;
  const promotion = totals.byKind.find((row) => row.kind === 'promotion');
  if (
    codes.uses + points.uses > (promotion?.uses ?? 0) ||
    codes.publicUses > codes.uses ||
    codes.platformShare + points.platformShare > (promotion?.platformShare ?? 0n) ||
    codes.sellerShare + points.sellerShare > (promotion?.sellerShare ?? 0n)
  ) {
    throw new RangeError('codes are more than the promotions they are part of');
  }
  return totals;
}

function checkedOther(other: OtherCosts): OtherCosts & { readonly amount: bigint } {
  const { rewards, pointsCredits: credits } = other;
  if (rewards.amount < 0n || rewards.orders < 0 || rewards.uses < rewards.orders) {
    throw new RangeError('rewards do not add up');
  }
  if (credits.count < 0 || credits.amount < 0n || (credits.count === 0 && credits.amount > 0n)) {
    throw new RangeError('credits do not add up');
  }
  return { ...other, amount: rewards.amount + credits.amount };
}

/**
 * The count that opens the card: the discounted orders, without any the orders with a commission
 * reward, without those the credits. One to four of them stay hidden however many of the next there
 * are: the total less the next row would tell their amount.
 */
const decidingCount = (totals: DiscountTotals, { rewards, pointsCredits }: OtherCosts): number =>
  totals.kept.orders || rewards.orders || pointsCredits.count;

/** The marketing cost of a period from its totals, those of the period before and its GMV. */
export function discountCostOf(
  current: DiscountTotals,
  previous: DiscountTotals,
  other: { readonly current: OtherCosts; readonly previous: OtherCosts },
  gmv: bigint,
): DiscountCost {
  const now = checked(current);
  const before = checked(previous);
  const beside = checkedOther(other.current);
  const besideBefore = checkedOther(other.previous);
  const previousAmount = heldBack(decidingCount(before, besideBefore))
    ? null
    : before.kept.amount + besideBefore.amount;
  const { orders, sellerShare } = now.kept;
  const amount = now.kept.amount + beside.amount;
  const platformShare = now.kept.platformShare + beside.amount;
  const deciding = decidingCount(now, beside);
  if (deciding < MIN_COUNT_BASE) {
    return { status: 'not-enough-data', orders: deciding, minimum: MIN_COUNT_BASE };
  }
  const byKind = new Map(now.byKind.map((row) => [row.kind, row]));
  const { codes, points } = now;
  const { rewards, pointsCredits } = beside;
  const promotion = byKind.get('promotion');
  const rowOf = (
    kind: CostKind,
  ): { readonly uses: number; readonly amount: bigint; readonly platformShare: bigint } => {
    switch (kind) {
      case 'promotion':
        return {
          uses: (promotion?.uses ?? 0) - codes.uses - points.uses,
          amount: (promotion?.amount ?? 0n) - codes.amount - points.amount,
          platformShare:
            (promotion?.platformShare ?? 0n) - codes.platformShare - points.platformShare,
        };
      case 'coupon':
        return codes;
      case 'points-reward':
        return {
          uses: points.uses + pointsCredits.count,
          amount: points.amount + pointsCredits.amount,
          platformShare: points.platformShare + pointsCredits.amount,
        };
      case 'seller-referral':
        return { uses: rewards.uses, amount: rewards.amount, platformShare: rewards.amount };
      default:
        return byKind.get(kind) ?? { uses: 0, amount: 0n, platformShare: 0n };
    }
  };
  const rows = COST_KINDS.map((kind) => {
    const { uses, amount: cost, platformShare: platform } = rowOf(kind);
    return { kind, uses, amount: cost, platformShare: platform };
  }).filter(
    ({ kind, uses }) =>
      uses > 0 || (kind === 'seller-referral' ? rewards.allowed : kind !== 'points-reward'),
  );
  const shares = sharesBp(
    rows.map((row) => row.amount),
    amount,
  );
  return {
    status: 'available',
    orders,
    amount,
    platformShare,
    sellerShare,
    platformShareBp: ratioBp(platformShare, amount),
    gmvShareBp: ratioBp(amount, gmv),
    change: delta(amount, previousAmount ?? 0n, MIN_MONEY_BASE),
    previousAmount,
    byKind: rows.map((row, index) =>
      heldBack(row.uses)
        ? { kind: row.kind, uses: null, amount: null, platformShare: null, shareBp: null }
        : { ...row, shareBp: shares[index] ?? null },
    ),
    released: heldBack(now.released.orders)
      ? null
      : { orders: now.released.orders, amount: now.released.amount },
    returned: now.returned === null || heldBack(now.returned.orders) ? null : now.returned,
    refundsCounted: now.returned !== null,
  };
}
