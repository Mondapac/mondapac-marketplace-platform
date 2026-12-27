import { minorUnitExponent, parseId } from '@mondapac/shared-kernel';
import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { FieldIssue } from './rewards';
import { earningOf, type OrderPointsState, type PaidPart } from './order-points';

// Extra points a shop gives on its own goods and pays for (marketing plan section 10, PR 6.8; ADR-0081).
// They come beside the points of a part of an order and follow them: waiting with them, final with them,
// taken back with a refund of the goods they were for. The shop pays for the ones that become final.

const minorUnitsOf = (currency: string): bigint => 10n ** BigInt(minorUnitExponent(currency));

/** The most products one arrangement names. */
export const MAX_SHOP_PRODUCTS = 50;

/** What one shop gives, one version; the highest number is in force. */
export interface ShopPointsTerms {
  readonly sellerId: Id<'Seller'>;
  readonly version: number;
  /** Whole extra points per major unit of the currency; 0: none. */
  readonly perMajor: number;
  /** On these products only; null: on everything the shop sells. */
  readonly productIds: readonly Id<'Product'>[] | null;
  /** What the shop pays for 100 points, tax not included: the price it agreed to when it saved. */
  readonly pricePer100: bigint;
  readonly currency: string;
  readonly setAt: Temporal.Instant;
  readonly setBy: Id<'Account'>;
}

/** The extra points of one part of an order, with what the shop pays for them. */
export interface ShopPoints {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly accountId: Id<'Account'>;
  readonly sellerId: Id<'Seller'>;
  readonly termsVersion: number;
  /** The Offers of the part they are for; null: all of it. */
  readonly offerIds: readonly Id<'Offer'>[] | null;
  /** What the buyer paid for those goods. */
  readonly goods: bigint;
  readonly given: bigint;
  readonly reversed: bigint;
  readonly state: OrderPointsState;
  readonly pricePer100: bigint;
  readonly currency: string;
  /** The rate of the tax on top of the charge, as it was when the points were given. */
  readonly taxRateBps: number;
  readonly createdAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
}

/** What the shop owes for its points, or gets back when a refund took them back later. */
export interface ShopPointsCharge {
  readonly id: Id<'LoyaltyShopCharge'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly kind: 'CHARGE' | 'RETURN';
  readonly points: bigint;
  /** Without tax; above zero. */
  readonly amount: bigint;
  readonly createdAt: Temporal.Instant;
}

/** The extra points of the goods that earn them, rounded down; store credit counts against all alike. */
export function shopPointsOf(
  part: Omit<PaidPart, 'sellerOrderId' | 'goods'>,
  goods: bigint,
  perMajor: number,
  minorUnitsPerMajor: bigint,
): bigint {
  return (earningOf({ ...part, goods }) * BigInt(perMajor)) / minorUnitsPerMajor;
}

/** What a shop pays for its extra points is at most this share of the goods, tax not included. */
const HIGHEST_COST_PERCENT = 50n;

/**
 * The highest price of 100 points at which `perMajor` points never cost more than that share, so that
 * the charge always fits in what the part of the order brings the shop.
 */
export const highestPriceFor = (perMajor: number, currency: string): bigint =>
  (HIGHEST_COST_PERCENT * minorUnitsOf(currency)) / BigInt(Math.max(1, perMajor));

/** What a number of points costs the shop, rounded half up; without tax. */
export const priceOf = (points: bigint, pricePer100: bigint): bigint =>
  (points * pricePer100 + 50n) / 100n;

/** What has to be charged or given back after the points moved; null: nothing. */
export function chargeAfter(
  before: ShopPoints,
  after: ShopPoints,
): Pick<ShopPointsCharge, 'kind' | 'points' | 'amount'> | null {
  if (after.state !== 'FINAL') return null;
  const paid = before.state === 'FINAL' ? before.given - before.reversed : 0n;
  const owed = after.given - after.reversed;
  const amount = priceOf(owed, after.pricePer100) - priceOf(paid, after.pricePer100);
  if (amount === 0n) return null;
  return amount > 0n
    ? { kind: 'CHARGE', points: owed - paid, amount }
    : { kind: 'RETURN', points: paid - owed, amount: -amount };
}

/** What a shop sends to change its extra points. */
export interface ShopTermsInput {
  readonly perMajor?: unknown;
  readonly productIds?: unknown;
}

export function readShopTerms(
  { perMajor, productIds }: ShopTermsInput,
  maxPerMajor: number,
):
  | { readonly value: Pick<ShopPointsTerms, 'perMajor' | 'productIds'> }
  | { readonly issues: readonly FieldIssue[] } {
  const issues: FieldIssue[] = [];
  const whole = typeof perMajor === 'number' && Number.isInteger(perMajor);
  if (!whole) issues.push({ path: 'perMajor', code: 'type' });
  else if (perMajor < 0 || perMajor > maxPerMajor) issues.push({ path: 'perMajor', code: 'range' });
  const ids = new Set<Id<'Product'>>();
  if (productIds !== null) {
    if (!Array.isArray(productIds)) issues.push({ path: 'productIds', code: 'type' });
    else if (productIds.length < 1 || productIds.length > MAX_SHOP_PRODUCTS) {
      issues.push({ path: 'productIds', code: 'length' });
    } else {
      for (const raw of productIds as unknown[]) {
        const id = typeof raw === 'string' ? parseId<'Product'>(raw) : null;
        if (id?.ok) ids.add(id.value);
        else {
          issues.push({ path: 'productIds', code: 'format' });
          break;
        }
      }
    }
  }
  if (!whole || issues.length > 0) return { issues };
  return { value: { perMajor, productIds: productIds === null ? null : [...ids].sort() } };
}
