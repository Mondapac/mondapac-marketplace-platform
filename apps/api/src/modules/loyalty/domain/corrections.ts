import type { Id, Temporal } from '@mondapac/shared-kernel';

// Points an admin gives a buyer or takes by hand (marketing plan section 10, PR 6.6). Within the
// Market's limits it is done at once; more waits for a second, different admin in System requests.
// Given and taken points both count up, so nobody makes room by taking some back.

/** Why: a closed list, as an audit field holds no free text. */
export const CORRECTION_REASONS = [
  'MISSING_POINTS',
  'WRONG_POINTS',
  'SERVICE_PROBLEM',
  'MISUSE',
  'OTHER',
] as const;
export type CorrectionReason = (typeof CORRECTION_REASONS)[number];

export const CORRECTION_NOTE_MAX = 500;

/** The Market's limits, in points. */
export interface CorrectionLimits {
  /** For one buyer in a month, by all admins together. */
  readonly buyerMonthPoints: number;
  /** For all buyers in a month, by one admin. */
  readonly staffMonthPoints: number;
  /** In one correction, also with a second admin. */
  readonly maxPoints: number;
}

export interface PointCorrection {
  readonly id: Id<'LoyaltyPointCorrection'>;
  readonly accountId: Id<'Account'>;
  /** Below zero: taken. */
  readonly points: number;
  readonly reason: CorrectionReason;
  readonly note: string | null;
  readonly requestKey: string;
  /** The first day of the Market's month. */
  readonly month: string;
  /** Who made it; of one over a limit, who approved it. */
  readonly by: Id<'Account'>;
  readonly systemRequestId: Id<'SystemRequest'> | null;
  readonly createdAt: Temporal.Instant;
}

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

/** Whole points, not zero, at most `max` either way. */
export const isCorrection = (value: unknown, max: number): value is number =>
  isWhole(value) && value !== 0 && Math.abs(value) <= max;

/** What a note must be: 1 to 500 characters after trimming, no control or bidi characters. */
export function correctionNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const note = raw.replace(/\r\n?/g, '\n').trim();
  if (note === '' || [...note].length > CORRECTION_NOTE_MAX) return null;
  return /[^\P{C}\n]/u.test(note) ? null : note;
}
