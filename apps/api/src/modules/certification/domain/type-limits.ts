import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { REQUIREMENT_KEY_PATTERN } from './type-requirement';
import { textOk } from './type-text';
import { MAX_WARNING_THRESHOLD_DAYS } from './warning-days';

// The limits of a certification type (certificate structure build brief 1.1b; data design 3.2,
// 3.3b): who can apply, how long a certificate may run, how many days it must have left, when the
// seller is reminded, and what the reviewer checks besides the Market's own checks. Pure.

export const MAX_ELIGIBLE_ACTIVITIES = 100;
export const MAX_VALIDITY_MONTHS = 120;
export const MAX_MIN_DAYS_LEFT = 365;
export const MAX_REMINDER_DAYS = 6;
export const MAX_REVIEW_CHECKS = 6;
export const MAX_REVIEW_CHECK_LENGTH = 200;
/** The shortest month: a validity of N months always has at least 28 N days. */
const SHORTEST_MONTH_DAYS = 28;

/** One extra check of the reviewer, in the admin's words; never shown to a seller. */
export interface TypeReviewCheck {
  /** Stable across revisions: a recorded result names it. */
  readonly key: string;
  readonly text: string;
}

export interface TypeLimits {
  /** The business activities whose sellers can apply; empty is every seller. */
  readonly eligibleActivityIds: readonly Id<'BusinessActivity'>[];
  /** The longest a certificate may run, in months; null is no limit. */
  readonly maxValidityMonths: number | null;
  /** The fewest days a certificate must have left when it is submitted; null is no limit. */
  readonly minDaysLeft: number | null;
  /** Days before the expiry a seller is reminded, largest first; empty is the Market's days. */
  readonly reminderDays: readonly number[];
  readonly reviewChecks: readonly TypeReviewCheck[];
}

/** No limit at all: what a revision saved before limits existed has. */
export const NO_TYPE_LIMITS: TypeLimits = Object.freeze({
  eligibleActivityIds: [],
  maxValidityMonths: null,
  minDaysLeft: null,
  reminderDays: [],
  reviewChecks: [],
});

export const limitsOf = (content: Partial<TypeLimits>): TypeLimits => ({
  eligibleActivityIds: content.eligibleActivityIds ?? [],
  maxValidityMonths: content.maxValidityMonths ?? null,
  minDaysLeft: content.minDaysLeft ?? null,
  reminderDays: content.reminderDays ?? [],
  reviewChecks: content.reviewChecks ?? [],
});

export type LimitProblem =
  | { readonly code: 'type.eligible-activities-invalid' }
  /** An added activity that is not an active one of the Market (its place in the list). */
  | { readonly code: 'type.eligible-activity-unknown'; readonly activity: number }
  | { readonly code: 'type.max-validity-invalid' }
  | { readonly code: 'type.min-days-left-invalid' }
  | { readonly code: 'type.min-days-left-exceeds-validity' }
  | { readonly code: 'type.reminder-days-invalid' }
  | { readonly code: 'type.limits-need-expiry' }
  | { readonly code: 'type.review-checks-too-many' }
  | { readonly code: 'type.review-check-key-invalid'; readonly check: number }
  | { readonly code: 'type.review-check-key-duplicate'; readonly check: number }
  | { readonly code: 'type.review-check-text-invalid'; readonly check: number };

const wholeIn = (value: number, max: number): boolean =>
  Number.isInteger(value) && value >= 1 && value <= max;

/**
 * Validates the limits of a revision. The validity, the days left and the reminders are about an
 * expiry date, so they need a type that requires one. Whether an activity exists is catalog's
 * answer and is checked by the use case.
 */
export function validateLimits(
  limits: TypeLimits,
  requiresExpiry: boolean,
): readonly LimitProblem[] {
  const problems: LimitProblem[] = [];
  const { eligibleActivityIds, maxValidityMonths, minDaysLeft, reminderDays, reviewChecks } =
    limits;
  if (
    eligibleActivityIds.length > MAX_ELIGIBLE_ACTIVITIES ||
    new Set(eligibleActivityIds).size !== eligibleActivityIds.length
  ) {
    problems.push({ code: 'type.eligible-activities-invalid' });
  }
  const validityOk = maxValidityMonths === null || wholeIn(maxValidityMonths, MAX_VALIDITY_MONTHS);
  if (!validityOk) problems.push({ code: 'type.max-validity-invalid' });
  if (minDaysLeft !== null) {
    if (!wholeIn(minDaysLeft, MAX_MIN_DAYS_LEFT)) {
      problems.push({ code: 'type.min-days-left-invalid' });
    } else if (
      validityOk &&
      maxValidityMonths !== null &&
      minDaysLeft > maxValidityMonths * SHORTEST_MONTH_DAYS
    ) {
      // No certificate could pass both limits all year round.
      problems.push({ code: 'type.min-days-left-exceeds-validity' });
    }
  }
  if (
    reminderDays.length > MAX_REMINDER_DAYS ||
    new Set(reminderDays).size !== reminderDays.length ||
    !reminderDays.every((days) => wholeIn(days, MAX_WARNING_THRESHOLD_DAYS))
  ) {
    problems.push({ code: 'type.reminder-days-invalid' });
  }
  if (
    !requiresExpiry &&
    (maxValidityMonths !== null || minDaysLeft !== null || reminderDays.length > 0)
  ) {
    problems.push({ code: 'type.limits-need-expiry' });
  }
  if (reviewChecks.length > MAX_REVIEW_CHECKS) {
    problems.push({ code: 'type.review-checks-too-many' });
    return problems;
  }
  const seen = new Set<string>();
  reviewChecks.forEach((entry, check) => {
    if (!REQUIREMENT_KEY_PATTERN.test(entry.key)) {
      problems.push({ code: 'type.review-check-key-invalid', check });
    } else if (seen.has(entry.key)) {
      problems.push({ code: 'type.review-check-key-duplicate', check });
    }
    seen.add(entry.key);
    if (!textOk(entry.text, MAX_REVIEW_CHECK_LENGTH)) {
      problems.push({ code: 'type.review-check-text-invalid', check });
    }
  });
  return problems;
}

export type LimitRelaxation =
  | 'eligible-activities-widened'
  | 'max-validity-eased'
  | 'min-days-left-eased'
  | 'review-check-removed';

const widened = (before: TypeLimits, after: TypeLimits): boolean =>
  before.eligibleActivityIds.length > 0 &&
  (after.eligibleActivityIds.length === 0 ||
    after.eligibleActivityIds.some((id) => !before.eligibleActivityIds.includes(id)));
const validityEased = (before: TypeLimits, after: TypeLimits): boolean =>
  before.maxValidityMonths !== null &&
  (after.maxValidityMonths === null || after.maxValidityMonths > before.maxValidityMonths);
const daysLeftEased = (before: TypeLimits, after: TypeLimits): boolean =>
  before.minDaysLeft !== null &&
  (after.minDaysLeft === null || after.minDaysLeft < before.minDaysLeft);

/**
 * What eases the limits (review condition R6): more sellers can apply, a longer validity, fewer
 * days left, or a removed check. Each waits for a second admin. A renamed check is a removal. The
 * reminder days and the wording or order of the checks do not wait.
 */
export function classifyLimits(before: TypeLimits, after: TypeLimits): readonly LimitRelaxation[] {
  const relaxations: LimitRelaxation[] = [];
  if (widened(before, after)) relaxations.push('eligible-activities-widened');
  if (validityEased(before, after)) relaxations.push('max-validity-eased');
  if (daysLeftEased(before, after)) relaxations.push('min-days-left-eased');
  const kept = new Set(after.reviewChecks.map((check) => check.key));
  if (before.reviewChecks.some((check) => !kept.has(check.key))) {
    relaxations.push('review-check-removed');
  }
  return relaxations;
}

interface DiffLine {
  readonly path: string;
  readonly before: string | boolean | null;
  readonly after: string | boolean | null;
  readonly relaxes: boolean;
}

/**
 * The lines of the diff a second admin reads for the limits: `eligibleActivities` (`all` or
 * `listed`), `eligibleActivities.<id>` (whether it is listed), `maxValidityMonths`, `minDaysLeft`,
 * `reminderDays` (numbers as text), `reviewChecks.<key>` (its text) and `review-check-order`.
 * `relaxes` is the rule of {@link classifyLimits}, on the line it is about.
 */
export function limitsDiff(before: TypeLimits, after: TypeLimits): readonly DiffLine[] {
  const lines: DiffLine[] = [];
  const line = (
    path: string,
    was: string | boolean | null,
    now: string | boolean | null,
    relaxes = false,
  ) => {
    if (was !== now) lines.push({ path, before: was, after: now, relaxes });
  };
  const scope = (ids: readonly string[]) => (ids.length === 0 ? 'all' : 'listed');
  const wasAll = before.eligibleActivityIds.length === 0;
  const isAll = after.eligibleActivityIds.length === 0;
  line(
    'eligibleActivities',
    scope(before.eligibleActivityIds),
    scope(after.eligibleActivityIds),
    isAll,
  );
  const text = (value: number | null) => (value === null ? null : String(value));
  line(
    'maxValidityMonths',
    text(before.maxValidityMonths),
    text(after.maxValidityMonths),
    validityEased(before, after),
  );
  line(
    'minDaysLeft',
    text(before.minDaysLeft),
    text(after.minDaysLeft),
    daysLeftEased(before, after),
  );
  const days = (values: readonly number[]) => (values.length === 0 ? null : values.join(', '));
  line('reminderDays', days(before.reminderDays), days(after.reminderDays));
  const was = new Map(before.reviewChecks.map((check) => [check.key, check.text]));
  const now = new Map(after.reviewChecks.map((check) => [check.key, check.text]));
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    line(`reviewChecks.${key}`, was.get(key) ?? null, now.get(key) ?? null, !now.has(key));
  }
  const shared = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) =>
    [...a.keys()].filter((key) => b.has(key)).join(', ');
  line('review-check-order', shared(was, now), shared(now, was));
  // After the other limits: a review request names a limited number of paths, and up to 200 ids
  // never push another limit out. The wording of the requirements, listed later, may fall out.
  for (const id of new Set([...before.eligibleActivityIds, ...after.eligibleActivityIds])) {
    const listed = before.eligibleActivityIds.includes(id);
    line(
      `eligibleActivities.${id}`,
      listed,
      after.eligibleActivityIds.includes(id),
      !listed && !wasAll,
    );
  }
  return lines;
}

/** The parts of the limits a seller's application is checked against and shown. */
export type ApplicationLimits = Omit<TypeLimits, 'reviewChecks'>;

export type LimitRefusal =
  | { readonly code: 'certificate.validity-too-long'; readonly max: number }
  | { readonly code: 'certificate.too-few-days-left'; readonly min: number };

/**
 * The dates of an application against the type's limits; null when they pass. `today` holds the
 * local date in each zone of the seller. The validity runs from the issue date, or from today when
 * there is none (a self-declaration) or it is later, and the same day of the last month still
 * counts. The days left run from today to the expiry date. When the seller's zones are on
 * different days, the stricter answer counts.
 */
export function limitRefusalOf(
  limits: Pick<ApplicationLimits, 'maxValidityMonths' | 'minDaysLeft'>,
  dates: {
    readonly issueDate: Temporal.PlainDate | null;
    readonly expiryDate: Temporal.PlainDate;
  },
  today: readonly [Temporal.PlainDate, ...Temporal.PlainDate[]],
): LimitRefusal | null {
  const days = [...today].sort((a, b) => Temporal.PlainDate.compare(a, b));
  const earliest = days[0]!;
  const latest = days.at(-1)!;
  const { maxValidityMonths: max, minDaysLeft: min } = limits;
  if (max !== null) {
    const { issueDate } = dates;
    const from =
      issueDate !== null && Temporal.PlainDate.compare(issueDate, earliest) < 0
        ? issueDate
        : earliest;
    if (Temporal.PlainDate.compare(dates.expiryDate, from.add({ months: max })) > 0) {
      return { code: 'certificate.validity-too-long', max };
    }
  }
  if (min !== null && latest.until(dates.expiryDate, { largestUnit: 'days' }).days < min) {
    return { code: 'certificate.too-few-days-left', min };
  }
  return null;
}

/** Whether a seller with `held` activities can apply: an empty list is everyone. */
export const isEligible = (
  limits: Pick<ApplicationLimits, 'eligibleActivityIds'>,
  held: readonly Id<'BusinessActivity'>[],
): boolean =>
  limits.eligibleActivityIds.length === 0 ||
  held.some((id) => limits.eligibleActivityIds.includes(id));
