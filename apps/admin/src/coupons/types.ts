// What the panel reads of the coupon routes (apps/api promotions, marketing plan PR 1.4): the
// Coupons super list with its counts, the two forms that give a coupon, one customer's coupons and
// the apologies that wait for a second admin. Amounts are digit strings of minor units with their own
// currency; instants are ISO strings.
import { PROMOTIONS_MANAGE, type Reward } from '../promotions/types.ts';

/** Gives an apology coupon for a paid order, within the Market's limits (protected). */
export const APOLOGY_GIVE = 'promotions.apology-coupon.give';
/** Approves or declines another admin's apology above a limit (protected). */
export const APOLOGY_APPROVE = 'promotions.apology-coupon.approve';

export type GiveKind = 'gift' | 'apology';
/** What an admin may give to a customer; an apology also reads that customer's orders. */
export const givesOf = (keys: { has(key: string): boolean }): readonly GiveKind[] => [
  ...(keys.has(PROMOTIONS_MANAGE) ? (['gift'] as const) : []),
  ...(keys.has(APOLOGY_GIVE) && keys.has('ordering.order.view') ? (['apology'] as const) : []),
];

export const COUPONS_HREF = '/coupons';
/** The Coupons page with the coupons of one customer. */
export const customerCouponsHref = (accountId: string): string =>
  `${COUPONS_HREF}?customer=${encodeURIComponent(accountId)}`;
/** The list route; its counts and its file are below it. */
export const COUPONS_LIST_PATH = 'promotions/admin/coupons/list';
/** The key of the list's saved filters in the shared registry. */
export const COUPONS_SAVED_KEY = 'admin.promotions.coupons';

export const COUPON_KINDS = ['CODE', 'CODES', 'GROUP', 'PERSONAL'] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];
export const COUPON_STATUSES = [
  'ACTIVE',
  'SCHEDULED',
  'PAUSED',
  'USED_UP',
  'EXPIRED',
  'CANCELLED',
] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];
export const COUPON_SOURCES = ['GIFT', 'APOLOGY', 'PACK', 'POINTS', 'INVITE'] as const;
export type CouponSource = (typeof COUPON_SOURCES)[number];
export type CouponState = 'ready' | 'held' | 'used' | 'ended' | 'cancelled';

export interface CouponRow {
  /** The promotion's id, or the coupon's when it is personal. */
  readonly id: string;
  readonly kind: CouponKind;
  readonly promotionId: string;
  /** The promotion's name. */
  readonly name: string;
  readonly code: string | null;
  readonly status: CouponStatus;
  readonly testMode: boolean;
  readonly reward: Reward;
  readonly currency: string;
  readonly uses: number;
  /** Null: no limit. */
  readonly maxUses: number | null;
  /** Generated codes only. */
  readonly codes: {
    readonly codes: number;
    readonly minUsesPerCode: number;
    readonly maxUsesPerCode: number;
  } | null;
  readonly groupId: string | null;
  readonly personal: {
    /** Null for an admin who may not see customers. */
    readonly customerAccountId: string | null;
    readonly source: CouponSource;
    readonly state: CouponState;
    readonly apologyReason: ApologyReason | null;
  } | null;
  readonly endsAt: string | null;
  readonly createdAt: string;
  /** Null for a viewer. */
  readonly costMinor: string | null;
}

export interface CouponCounts {
  readonly counts: Readonly<Record<string, number>>;
  /** The tax ruling is open: a coupon can only be given for test orders. */
  readonly testModeOnly: boolean;
}

export const APOLOGY_REASONS = [
  'LATE_DELIVERY',
  'MISSING_ITEM',
  'WRONG_ITEM',
  'POOR_QUALITY',
  'SERVICE_PROBLEM',
  'OTHER',
] as const;
export type ApologyReason = (typeof APOLOGY_REASONS)[number];
export const DECLINE_REASONS = [
  'NOT_JUSTIFIED',
  'AMOUNT_TOO_HIGH',
  'DUPLICATE',
  'WRONG_ORDER',
  'OTHER',
] as const;
export const APOLOGY_NOTE_MAX = 500;
export const COUPON_USES_MAX = 1000;

/** A promotion a coupon can come from. */
export interface CouponPromotion {
  readonly id: string;
  readonly name: string;
  readonly reward: Reward;
  readonly currency: string;
  readonly endsAt: string | null;
  readonly testMode: boolean;
}
export interface CouponOptions {
  readonly currency: string;
  readonly timeZone: string;
  readonly testModeOnly: boolean;
  readonly promotions: readonly CouponPromotion[];
}
export interface ApologyOptions extends CouponOptions {
  /** What one order may be given in all, and one admin in a calendar month. */
  readonly perOrderMinor: string;
  readonly monthlyMinor: string;
  readonly usedInMonthMinor: string;
}

/** One coupon of a customer (GET promotions/admin/customers/:id/coupons). */
export interface Coupon {
  readonly id: string;
  readonly customerAccountId: string;
  readonly promotionId: string;
  readonly promotionName: string;
  readonly source: CouponSource;
  readonly state: CouponState;
  readonly reward: Reward;
  readonly currency: string;
  readonly maxUses: number;
  readonly uses: number;
  readonly endsAt: string | null;
  readonly testMode: boolean;
  readonly grantedAt: string;
}

export interface Apology {
  readonly id: string;
  readonly status: 'GIVEN' | 'PENDING' | 'APPROVED' | 'DECLINED' | 'CLOSED';
  /** The limit it passed. */
  readonly overLimit: 'ORDER' | 'MONTH' | null;
  /** Null for an admin who may not see customers. */
  readonly customerAccountId: string | null;
  readonly orderId: string;
  readonly amountMinor: string;
  readonly currency: string;
  readonly reason: ApologyReason;
  readonly note: string | null;
  readonly requestedAt: string;
}
export interface PendingApology extends Apology {
  readonly promotionName: string | null;
  readonly requestedByName: string | null;
  readonly isOwnRequest: boolean;
}
export interface PendingApologies {
  readonly items: readonly PendingApology[];
  readonly total: number;
}

/** What the cancel dialog needs to know of a personal coupon. */
export interface CouponTarget {
  readonly id: string;
  /** The coupon as its row names it: its promotion, which many coupons share. */
  readonly name: string;
  /** What tells it from the others: its worth, why it was given and when. */
  readonly detail: string;
}
/** Every use is not taken, and it has not ended or been cancelled before. */
export const canCancel = (row: CouponRow): boolean =>
  row.personal !== null && (row.personal.state === 'ready' || row.personal.state === 'held');
