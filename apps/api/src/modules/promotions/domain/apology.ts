import type { Id, Temporal } from '@mondapac/shared-kernel';

// The apology coupon (marketing phase 1, PR 1.4; plan R9): when something went wrong with an order,
// an admin gives its customer a personal coupon of a fixed amount. Within the Market's two limits
// (what one order may be given in all, and what one admin may give in a calendar month of the
// Market's zone) it is given at once; above either one it waits for a second, different admin.

/** Why an apology is given: a closed list, as an audit field holds no free text. */
export const APOLOGY_REASONS = [
  'LATE_DELIVERY',
  'MISSING_ITEM',
  'WRONG_ITEM',
  'POOR_QUALITY',
  'SERVICE_PROBLEM',
  'OTHER',
] as const;
export type ApologyReason = (typeof APOLOGY_REASONS)[number];

/** Why a second admin declines a request. */
export const APOLOGY_DECLINE_REASONS = [
  'NOT_JUSTIFIED',
  'AMOUNT_TOO_HIGH',
  'DUPLICATE',
  'WRONG_ORDER',
  'OTHER',
] as const;
export type ApologyDeclineReason = (typeof APOLOGY_DECLINE_REASONS)[number];

/**
 * `GIVEN`: within the limits, the coupon exists. `PENDING`: waits for a second admin, no coupon.
 * `APPROVED`: a second admin gave it. `DECLINED`: a second admin did not. `CLOSED`: the customer's
 * account was deleted while it waited.
 */
export const APOLOGY_STATUSES = ['GIVEN', 'PENDING', 'APPROVED', 'DECLINED', 'CLOSED'] as const;
export type ApologyStatus = (typeof APOLOGY_STATUSES)[number];

/** The statuses that count towards the limits (unless the coupon was cancelled unused). */
export const COUNTED_APOLOGY_STATUSES: readonly ApologyStatus[] = ['GIVEN', 'PENDING', 'APPROVED'];

/** Which limit sent the apology to a second admin. */
export const APOLOGY_LIMITS = ['ORDER', 'MONTH'] as const;
export type ApologyLimit = (typeof APOLOGY_LIMITS)[number];

/** The Market's limits, in minor units of its currency. */
export interface ApologyLimits {
  readonly perOrderMinor: bigint;
  readonly monthlyPerStaffMinor: bigint;
}

export interface ApologyRecord {
  readonly id: Id<'CouponApology'>;
  readonly promotionId: Id<'Promotion'>;
  readonly customerAccountId: Id<'Account'>;
  readonly orderId: Id<'Order'>;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly reason: ApologyReason;
  /** For the admins only; blanked when the customer's account is deleted. */
  readonly note: string | null;
  readonly endsAt: Temporal.Instant | null;
  readonly issueKey: string;
  /** `YYYY-MM` in the Market's zone: the month of the requester it counts in, also when approved later. */
  readonly localMonth: string;
  readonly status: ApologyStatus;
  /** Null when it was given at once. */
  readonly overLimit: ApologyLimit | null;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly declineReason: ApologyDeclineReason | null;
  /** Set when the coupon exists: `GIVEN` and `APPROVED`. */
  readonly couponId: Id<'Coupon'> | null;
}

/** Which limit an apology of `amount` would pass, or null. Exactly at a limit is within it. */
export function overLimitOf(input: {
  readonly amount: bigint;
  /** Counted for the order already, whoever gave it. */
  readonly usedOnOrder: bigint;
  /** Counted for this admin in this month already. */
  readonly usedInMonth: bigint;
  readonly limits: ApologyLimits;
}): ApologyLimit | null {
  if (input.usedOnOrder + input.amount > input.limits.perOrderMinor) return 'ORDER';
  if (input.usedInMonth + input.amount > input.limits.monthlyPerStaffMinor) return 'MONTH';
  return null;
}

/** The calendar month of `now` in the Market's zone (ADR-0005), as `YYYY-MM`. */
export const localMonthOf = (now: Temporal.Instant, timeZone: string): string =>
  now.toZonedDateTimeISO(timeZone).toPlainDate().toString().slice(0, 7);

const NOTE_MAX = 500;

/**
 * The note as stored, or what is wrong with it: trimmed, 1 to 500 characters, no control or format
 * character but a line break. Absent and blank are no note.
 */
export function apologyNoteOf(
  value: unknown,
):
  | { readonly ok: true; readonly note: string | null }
  | { readonly ok: false; readonly code: 'type' | 'length' | 'format' } {
  if (value === undefined || value === null) return { ok: true, note: null };
  if (typeof value !== 'string') return { ok: false, code: 'type' };
  const note = value.replace(/\r\n?/g, '\n').trim();
  if (note === '') return { ok: true, note: null };
  if ([...note].length > NOTE_MAX) return { ok: false, code: 'length' };
  return /[^\P{C}\n]/u.test(note) ? { ok: false, code: 'format' } : { ok: true, note };
}
