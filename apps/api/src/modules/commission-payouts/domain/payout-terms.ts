import type { Temporal } from '@mondapac/shared-kernel';

// Payout terms (Phase 5 package 6b; G2 4.4, 3.2). The first terms of a Market come from Market config
// (`commissionPayouts.payoutTerms`, no core default); payout-settings.ts puts the dated values of the Market
// and of one seller over them. The hold bounds are platform-wide code constants, enforced in the config
// schema, on write, on read and as database CHECKs.

/**
 * The platform-wide bounds of a hold, in days (G2 4.4): code constants, not Market values. The
 * Market config schema (platform/market-config) and the database CHECKs carry the same numbers;
 * a test asserts that they agree.
 */
export const MIN_HOLD_DAYS = 7;
export const MAX_HOLD_DAYS = 60;

export const PAYOUT_WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type PayoutWeekday = (typeof PAYOUT_WEEKDAYS)[number];

export const APPROVAL_MODES = ['AUTO', 'MANUAL'] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

/** Who confirmed a delivery: the carrier's booking, or the seller's click. */
export const ANCHOR_SOURCES = ['carrier', 'seller-click'] as const;
export type AnchorSource = (typeof ANCHOR_SOURCES)[number];

/** The terms in force for a seller at an instant. */
export interface PayoutTerms {
  readonly weekdays: readonly PayoutWeekday[];
  /** HH:mm in the seller's own zone. */
  readonly localTime: string;
  readonly holdDaysCarrier: number;
  readonly holdDaysSellerClick: number;
  /** Minor units of the Market currency. */
  readonly minimumMinor: bigint;
  readonly approvalMode: ApprovalMode;
  /** Market config only; the payout run (package 6d) acts on it. */
  readonly firstPayoutManual: boolean;
}

export const isHoldDays = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= MIN_HOLD_DAYS &&
  value <= MAX_HOLD_DAYS;

const LOCAL_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

// ---------------------------------------------------------------------------------------------
// Storage forms: a weekday bitmask (bit 0 = Monday) and the minute of the local day.

export function weekdaysToMask(weekdays: readonly PayoutWeekday[]): number {
  return weekdays.reduce((mask, day) => mask | (1 << PAYOUT_WEEKDAYS.indexOf(day)), 0);
}

export function maskToWeekdays(mask: number): readonly PayoutWeekday[] {
  return PAYOUT_WEEKDAYS.filter((_, index) => (mask & (1 << index)) !== 0);
}

export function localTimeToMinute(localTime: string): number | null {
  const match = LOCAL_TIME.exec(localTime);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

export function minuteToLocalTime(minute: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
}

// ---------------------------------------------------------------------------------------------
// The Market's terms, from Market config.

export interface MarketPayoutTermsConfig {
  readonly weekdays: readonly PayoutWeekday[];
  readonly localTime: string;
  readonly holdDaysCarrier: number;
  readonly holdDaysSellerClick: number;
  readonly minimumMinor: number;
  /** The most any minimum may be, the Market's and a seller's alike (minor units). */
  readonly minimumMinorCap: number;
  readonly approvalMode: ApprovalMode;
  readonly firstPayoutManual: boolean;
}

export type TermsUnavailable = { readonly code: 'commission-payouts.terms-unavailable' };

// ---------------------------------------------------------------------------------------------
// The eligibility anchor.

export const holdDaysFor = (
  source: AnchorSource,
  terms: Pick<PayoutTerms, 'holdDaysCarrier' | 'holdDaysSellerClick'>,
): number => (source === 'carrier' ? terms.holdDaysCarrier : terms.holdDaysSellerClick);

/**
 * The instant a delivered seller order's money becomes eligible: the delivery plus the hold, in
 * exact 24-hour days, computed on the instant (never on a local calendar, never with `Date`).
 */
export const eligibleAtOf = (deliveredAt: Temporal.Instant, holdDays: number): Temporal.Instant =>
  deliveredAt.add({ hours: holdDays * 24 });

// ---------------------------------------------------------------------------------------------
// Why an admin changed a seller's terms.

/**
 * The reasons an admin chose from before ADR-0077 gave each change a text of its own: old rows of the audit
 * log carry them.
 */
export const TERMS_CHANGE_REASONS = [
  'seller-request',
  'risk-review',
  'correction',
  'policy',
] as const;
