import { Temporal } from '@mondapac/shared-kernel';
import { isFresh, type RegisterCheck } from './register-check';

// Whether the business number of an approved seller counts as checked again before money is paid out
// (commission-payouts design 4.6 condition 6, request S-e; accounting 1.7). Pure rules.

/**
 * `done`: the register said not long ago that the number is active. `not-done`: it did not, or it said
 * the opposite. `no-register`: the Market has no register to ask, and nothing is known against the number.
 */
export type BusinessRecheck = 'done' | 'not-done' | 'no-register';

/**
 * An answer counts for two rounds of the monthly check. The check asks again only after one round
 * (`maxResultAgeDays`) and spreads its work over days, so after exactly one round every seller would be
 * held for some days of each month.
 */
const RECHECK_ROUNDS = 2;
/** The longest an answer counts, whatever a Market configures. */
export const MAX_RECHECK_AGE_DAYS = 60;
/** How far the clocks of two nodes may differ: an answer dated later than this from now proves nothing. */
const CLOCK_TOLERANCE_MINUTES = 5;

/**
 * `check` is the latest answer about the number of the approved revision, null when nobody asked.
 * `maxResultAgeDays` is null in a Market without a register. A definite negative counts at once and at
 * any age; it ends only with a later `active` answer. Differences in the name or the postcode do not
 * count: a person judged them at the approval.
 */
export function businessRecheckOf(
  check: RegisterCheck | null,
  now: Temporal.Instant,
  maxResultAgeDays: number | null,
): BusinessRecheck {
  if (check !== null && check.definiteNegativeAt !== null) return 'not-done';
  if (maxResultAgeDays === null) return 'no-register';
  if (check === null || check.outcome !== 'active') return 'not-done';
  const latest = now.add({ minutes: CLOCK_TOLERANCE_MINUTES });
  if (Temporal.Instant.compare(check.checkedAt, latest) > 0) return 'not-done';
  const days = Math.min(maxResultAgeDays * RECHECK_ROUNDS, MAX_RECHECK_AGE_DAYS);
  return isFresh(check, now, days) ? 'done' : 'not-done';
}
