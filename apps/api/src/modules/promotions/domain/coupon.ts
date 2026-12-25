import { parseId } from '@mondapac/shared-kernel';
import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { PromotionRecord } from './promotion';

// A personal coupon (marketing phase 1, PR 1.2): a generated code that is one customer's from the
// start. Nobody ever sees or types the code; the customer picks the coupon and the cart carries its
// reference in the place of a code, so it takes the one code of the order and goes the way every
// code goes: the same calculation, the same use row, the same release. What it takes off is said by
// its BATCH_CODE promotion alone.

/** Why a coupon was given. `PACK` is for the packs of the membership plan. */
export const COUPON_SOURCES = ['GIFT', 'APOLOGY', 'PACK', 'POINTS', 'INVITE'] as const;
export type CouponSource = (typeof COUPON_SOURCES)[number];

export const COUPON_CANCEL_REASONS = ['ADMIN', 'ACCOUNT_DELETED'] as const;
export type CouponCancelReason = (typeof COUPON_CANCEL_REASONS)[number];

/** A coupon with the uses its code's row and use rows hold. */
export interface CouponRecord {
  readonly id: Id<'Coupon'>;
  readonly codeHash: string;
  readonly promotionId: Id<'Promotion'>;
  readonly customerAccountId: Id<'Account'>;
  readonly source: CouponSource;
  readonly sourceRef: string | null;
  readonly issueKey: string;
  /** Takes this much off instead of the promotion's fixed amount. */
  readonly amountMinor: bigint | null;
  /** The most one use takes off, whatever its promotion becomes; null for the promotion's cap alone. */
  readonly capMinor: bigint | null;
  readonly testMode: boolean;
  readonly endsAt: Temporal.Instant | null;
  readonly grantedAt: Temporal.Instant;
  readonly grantedByAccountId: Id<'Account'> | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly cancelledByAccountId: Id<'Account'> | null;
  readonly cancelReason: CouponCancelReason | null;
  readonly maxUses: number;
  /** The uses orders hold now, reserved or confirmed. */
  readonly uses: number;
  /** Those of them whose order is paid. */
  readonly confirmedUses: number;
}

/**
 * `ready`: can be used. `held`: every use left is in an unpaid checkout. `used`: every use is in a
 * paid order. `ended`, `cancelled`: uses are left that can no longer be taken. Never stored: a use
 * that comes back (an unpaid order that ends, an order the seller refused whole) changes it here.
 */
export const COUPON_STATES = ['ready', 'held', 'used', 'ended', 'cancelled'] as const;
export type CouponState = (typeof COUPON_STATES)[number];

/** When the coupon stops being good: its own end, and never after its promotion's. */
export function couponEndsAt(
  coupon: Pick<CouponRecord, 'endsAt'>,
  promotion: Pick<PromotionRecord, 'endsAt'>,
): Temporal.Instant | null {
  const [own, whole] = [coupon.endsAt, promotion.endsAt];
  if (own === null || whole === null) return own ?? whole;
  return own.epochMilliseconds <= whole.epochMilliseconds ? own : whole;
}

export const isPast = (end: Temporal.Instant | null, now: Temporal.Instant): boolean =>
  end !== null && end.epochMilliseconds <= now.epochMilliseconds;

export function couponStateOf(
  coupon: CouponRecord,
  promotion: Pick<PromotionRecord, 'endsAt'>,
  now: Temporal.Instant,
): CouponState {
  if (coupon.confirmedUses >= coupon.maxUses) return 'used';
  if (coupon.uses >= coupon.maxUses) return 'held';
  if (coupon.cancelledAt !== null) return 'cancelled';
  return isPast(couponEndsAt(coupon, promotion), now) ? 'ended' : 'ready';
}

/** Whether the coupon itself is over, whatever its promotion says: cancelled, or past its own end. */
export const isCouponOver = (coupon: CouponRecord, now: Temporal.Instant): boolean =>
  coupon.cancelledAt !== null || isPast(coupon.endsAt, now);

const REFERENCE = /^COUPON-([0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12})$/;

/**
 * What the customer's cart sends in the place of a code to use the coupon. Not a secret: it does
 * nothing for any other account. Longer than any public code may be, so it can never be one.
 */
export const couponReference = (id: Id<'Coupon'>): string => `COUPON-${id.toUpperCase()}`;

/** The coupon an entered (normalised) text refers to; null when it is an ordinary code. */
export function couponIdOf(code: string): Id<'Coupon'> | null {
  const text = REFERENCE.exec(code)?.[1];
  const parsed = text === undefined ? null : parseId<'Coupon'>(text.toLowerCase());
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/**
 * The text that is hashed for the coupon's code row. Entered codes are upper-cased before they are
 * hashed, so no entered text can ever be this one.
 */
export const couponCodeText = (id: Id<'Coupon'>): string => `coupon-grant|${id}`;

/**
 * The promotion as this coupon gives it: with the coupon's own amount, when it has one, and never
 * more than the coupon's own cap, also after the promotion was edited.
 */
export function withCouponAmount(
  promotion: PromotionRecord,
  own: Pick<CouponRecord, 'amountMinor' | 'capMinor'>,
): PromotionRecord {
  if (own.amountMinor !== null) {
    return { ...promotion, reward: { kind: 'FIXED', amount: own.amountMinor } };
  }
  const cap = own.capMinor;
  if (cap === null) return promotion;
  if (promotion.reward.kind === 'FIXED') {
    return promotion.reward.amount <= cap
      ? promotion
      : { ...promotion, reward: { kind: 'FIXED', amount: cap } };
  }
  return promotion.capMinor !== null && promotion.capMinor <= cap
    ? promotion
    : { ...promotion, capMinor: cap };
}
