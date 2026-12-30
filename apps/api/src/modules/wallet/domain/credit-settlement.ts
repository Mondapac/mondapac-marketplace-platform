import type { Temporal } from '@mondapac/shared-kernel';
import { isPastExpiry, type ApprovalReason } from './admin-credit';
import type { Lot } from './lots';

// Settling all the store credit a customer has left (before their account is deleted), with the
// customer's agreement. Promotional credit is given up. Credit from refunds is the customer's own
// money: an admin says whether it was paid back outside the wallet or the customer gave it up.
//
// Every settlement is a request row. Within the caps of an admin's credit (the numbers of the
// Market's wallet settings) it is `settled` at once. A refund part above the per-issue cap, or more
// in one day than the daily cap, waits (`pending`) for a second, different admin, who approves or
// rejects it; it expires if nobody does. The wallet is emptied only when it is settled or approved.

export const REFUND_OUTCOMES = ['paid-back', 'given-up'] as const;
export type RefundOutcome = (typeof REFUND_OUTCOMES)[number];

/** What is left in a wallet, by where it came from. */
export interface CreditParts {
  readonly promo: bigint;
  readonly refund: bigint;
}

/** What is left in these lots, by source; a lot that expired but was not swept yet counts. */
export const partsOf = (lots: readonly Lot[]): CreditParts =>
  lots.reduce<CreditParts>(
    (sum, lot) => ({ ...sum, [lot.source]: sum[lot.source] + lot.remaining }),
    { promo: 0n, refund: 0n },
  );

/** The support ticket of the agreement: the form of a deletion request's ticket, and no long number. */
const TICKET_REF = /^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$/;
const PAYMENT_REF = /^[A-Za-z0-9][A-Za-z0-9._#/-]{2,63}$/;
/** As long as the shortest bank account with its branch, or a card number. */
const ACCOUNT_NUMBER = /([0-9][._#/-]*){12}/;

export const isTicketRef = (value: unknown): value is string =>
  typeof value === 'string' && TICKET_REF.test(value) && !ACCOUNT_NUMBER.test(value);

/**
 * What tells two payment references apart: letters and digits, in lower case, so that a comma or a
 * dash more is the same payment. A CHECK of the table writes the same rule.
 */
export const paymentReferenceKey = (reference: string): string =>
  reference.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A payment's reference has a letter and no long number: never a card or a bank account. */
export const isPaymentReference = (value: unknown): value is string =>
  typeof value === 'string' &&
  PAYMENT_REF.test(value) &&
  /[A-Za-z]/.test(value) &&
  !ACCOUNT_NUMBER.test(value);

export interface RefundAnswer {
  readonly outcome: RefundOutcome | null;
  readonly paymentReference: string | null;
}

/**
 * What became of the credit from refunds, or the fields that are wrong: an outcome exactly when
 * there is such credit, a payment reference exactly when it was paid back.
 */
export function refundAnswer(
  refund: bigint,
  outcome: unknown,
  paymentReference: unknown,
): RefundAnswer | readonly { path: string; code: string }[] {
  if (refund === 0n) {
    const extra = [
      ...(outcome === undefined ? [] : [{ path: 'refundOutcome', code: 'not-allowed' }]),
      ...(paymentReference === undefined
        ? []
        : [{ path: 'paymentReference', code: 'not-allowed' }]),
    ];
    return extra.length > 0 ? extra : { outcome: null, paymentReference: null };
  }
  if (outcome === 'given-up') {
    return paymentReference === undefined
      ? { outcome, paymentReference: null }
      : [{ path: 'paymentReference', code: 'not-allowed' }];
  }
  if (outcome === 'paid-back') {
    return isPaymentReference(paymentReference)
      ? { outcome, paymentReference }
      : [{ path: 'paymentReference', code: 'format' }];
  }
  return [{ path: 'refundOutcome', code: 'value' }];
}

/**
 * What a request takes from a customer's wallet: `settle`, all that is left with the customer's
 * agreement; `take-back`, one credit that an admin or a promotion gave, up to what is not spent of it.
 */
export const SETTLEMENT_KINDS = ['settle', 'take-back'] as const;
export type SettlementKind = (typeof SETTLEMENT_KINDS)[number];

export const isSettlementKind = (value: unknown): value is SettlementKind =>
  typeof value === 'string' && (SETTLEMENT_KINDS as readonly string[]).includes(value);

/** The reason code of a take-back's journal, whatever the admin's reason. */
export const TAKEN_BACK_REASON = 'credit-taken-back';

/** Why an admin takes a credit back: a closed list, for the admins only. */
export const TAKE_BACK_REASONS = [
  'wrong-customer',
  'wrong-amount',
  'duplicate',
  'not-justified',
  'misuse',
] as const;
export type TakeBackReason = (typeof TAKE_BACK_REASONS)[number];

export const isTakeBackReason = (value: unknown): value is TakeBackReason =>
  typeof value === 'string' && (TAKE_BACK_REASONS as readonly string[]).includes(value);

/** For a promotion's credit no admin chose the customer or the amount. A CHECK writes the same list. */
const PROMOTION_TAKE_BACK_REASONS: readonly TakeBackReason[] = [
  'duplicate',
  'not-justified',
  'misuse',
];

export const isPromotionTakeBackReason = (value: unknown): value is TakeBackReason =>
  isTakeBackReason(value) && PROMOTION_TAKE_BACK_REASONS.includes(value);

export const SETTLEMENT_STATUSES = [
  'settled',
  'pending',
  'approved',
  'rejected',
  'expired',
] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

/** What counts toward the admin's day: done at once, waiting, or approved by a second admin. */
export const COUNTED_SETTLEMENT_STATUSES: readonly SettlementStatus[] = [
  'settled',
  'pending',
  'approved',
];

/** Why a second admin rejects a settlement: a closed list. */
export const SETTLEMENT_REJECT_REASONS = [
  'no-agreement',
  'payment-not-found',
  'wrong-details',
  'duplicate',
  'policy',
] as const;
export type SettlementRejectReason = (typeof SETTLEMENT_REJECT_REASONS)[number];

export const isSettlementRejectReason = (value: unknown): value is SettlementRejectReason =>
  typeof value === 'string' && (SETTLEMENT_REJECT_REASONS as readonly string[]).includes(value);

/** The reject reasons of a take-back: there is no agreement and no payment to look for. */
const TAKE_BACK_REJECT_REASONS: readonly SettlementRejectReason[] = [
  'wrong-details',
  'duplicate',
  'policy',
];

export const rejectReasonFits = (kind: SettlementKind, reason: SettlementRejectReason): boolean =>
  kind === 'settle' || TAKE_BACK_REJECT_REASONS.includes(reason);

/**
 * Whether a settlement needs a second admin: the refund part (the customer's own money) above the
 * per-issue cap, or both parts together past what is left of the admin's day. Exactly at a cap is
 * within it. Null: it is settled at once.
 */
export function settlementApprovalNeeded(input: {
  readonly promo: bigint;
  readonly refund: bigint;
  readonly usedToday: bigint;
  readonly issueCap: bigint;
  readonly dailyCap: bigint;
}): ApprovalReason | null {
  if (input.refund > input.issueCap) return 'issue-cap';
  if (input.usedToday + input.promo + input.refund > input.dailyCap) return 'daily-cap';
  return null;
}

/** What a take-back is measured against. */
export interface TakeBackLimits {
  /** What was already taken back of this credit, by any admin, with or without a second one. */
  readonly takenBack: bigint;
  /** What the admin settled and took back that day. */
  readonly usedToday: bigint;
  readonly issueCap: bigint;
  readonly dailyCap: bigint;
}

/**
 * Whether a take-back needs a second admin. The customer did not agree to it, so the per-issue cap is on
 * the amount, together with all that was taken back of the same credit before: a
 * credit is not taken back in small parts past the cap. The admin's day is the one of settlements.
 */
export function takeBackApprovalNeeded(
  amount: bigint,
  { takenBack, usedToday, issueCap, dailyCap }: TakeBackLimits,
): ApprovalReason | null {
  if (takenBack + amount > issueCap) return 'issue-cap';
  if (usedToday + amount > dailyCap) return 'daily-cap';
  return null;
}

/** The most that goes without a second admin now; the rule of {@link takeBackApprovalNeeded}. */
export function takeBackAlone(limits: TakeBackLimits): bigint {
  const credit = limits.issueCap - limits.takenBack;
  const day = limits.dailyCap - limits.usedToday;
  const least = credit < day ? credit : day;
  return least > 0n ? least : 0n;
}

/** What is left of a credit: not spent, not set aside for an order, and not past its last day. */
export const leftOf = (lot: Pick<Lot, 'remaining' | 'expiresAt'>, now: Temporal.Instant): bigint =>
  isPastExpiry(lot.expiresAt, now) ? 0n : lot.remaining;
