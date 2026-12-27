import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { RegisterSnapshot } from './business-file-revision';
import {
  isFresh,
  type RegisterCheck,
  type RegisterStaleReason,
  type RegisterState,
} from './register-check';

// The review checks of a revision and the register guard of an approval (sellers design 2.1, 3.1,
// 3.4, 7.3; data design 3.3; slice 7a-decide). Pure rules: the register is named only by Market
// configuration, so whether the Market has a lookup and its maximum result age arrive as inputs.

/**
 * The one check code the design fixes (data design S8): the reviewer looked the identifier up in
 * the register by hand. Codes a Market lists in configuration join with the slice that reads them.
 */
export const MANUAL_REGISTER_CHECK = 'manual-register-check';

/**
 * How long a manual register check counts in a Market without a register lookup (with one, the
 * Market's maximum result age applies to the reading by hand as to a lookup result).
 */
export const MANUAL_CHECK_MAX_AGE_DAYS = 30;

/**
 * The check code of a ticked item of a business activity's review checklist (business activities
 * v2, phase 5; ADR-0040 decision 4): `checklist-` and the item's id, inside the code pattern of
 * `review_checks`. The item's text at the time is in the activity's revision history.
 */
export const CHECKLIST_CHECK_PREFIX = 'checklist-';

export const checklistCheckCode = (itemId: Id<'ActivityChecklistItem'>): string =>
  `${CHECKLIST_CHECK_PREFIX}${itemId.toLowerCase()}`;

/** A ticked checklist item of one revision: who ticked it and when. */
export interface ChecklistTick {
  readonly itemId: Id<'ActivityChecklistItem'>;
  readonly recordedByAccountId: Id<'Account'>;
  readonly recordedAt: Temporal.Instant;
}

/**
 * The review checklist rule of an approval (business activities v2, phase 5): every item of every
 * activity the seller carries must be ticked, and the reviewer names exactly the items they saw.
 * Pure: `required` is the item ids of the seller's activities now, `given` what the request names.
 * - an id the seller's checklists do not hold (the page is stale: an item was removed or the
 *   seller's activities changed) is `review.checklist-changed`;
 * - a required item not given is `review.checklist-incomplete`, with the missing ids.
 */
export function checklistGuard(
  required: readonly Id<'ActivityChecklistItem'>[],
  given: readonly Id<'ActivityChecklistItem'>[],
): Result<
  void,
  | { readonly code: 'review.checklist-changed' }
  | {
      readonly code: 'review.checklist-incomplete';
      readonly missing: readonly Id<'ActivityChecklistItem'>[];
    }
> {
  const known = new Set<string>(required.map((id) => id.toLowerCase()));
  const named = new Set<string>(given.map((id) => id.toLowerCase()));
  for (const id of named) if (!known.has(id)) return err({ code: 'review.checklist-changed' });
  const missing = required.filter((id) => !named.has(id.toLowerCase()));
  return missing.length > 0 ? err({ code: 'review.checklist-incomplete', missing }) : ok(undefined);
}

/** What the reviewer read in the register by hand (data design 3.3). */
export const OBSERVED_REGISTER_OUTCOMES = ['active', 'not-found', 'cancelled'] as const;
export type ObservedRegisterOutcome = (typeof OBSERVED_REGISTER_OUTCOMES)[number];

/** A recorded manual register check of one revision. */
export interface ManualRegisterCheck {
  readonly revisionId: Id<'BusinessFileRevision'>;
  readonly observed: ObservedRegisterOutcome;
  readonly recordedByAccountId: Id<'Account'>;
  readonly recordedAt: Temporal.Instant;
}

/** Why the register refuses an approval (design 3.4, AC 31, AC 32); codes only. */
export type RegisterGuardRefused =
  | { readonly code: 'review.register-negative' }
  | { readonly code: 'review.manual-register-check-required' };

export interface RegisterGuardInput {
  /** Whether revision N carries an identifier (its `identifier_index`). */
  readonly hasIdentifier: boolean;
  /** The Market's maximum result age when it has a register lookup; null when it has none. */
  readonly lookupMaxResultAgeDays: number | null;
  /** What the submission recorded of the register (revision N's snapshot). */
  readonly snapshot: RegisterSnapshot;
  /** When revision N was submitted: from then on the draft is frozen to its content. */
  readonly submittedAt: Temporal.Instant;
  /** The stored result of (seller, revision N's identifier index) now, or null. */
  readonly check: RegisterCheck | null;
  /** The manual register check recorded on revision N, or null. */
  readonly manual: ManualRegisterCheck | null;
  readonly now: Temporal.Instant;
}

/** What a pending submission says about the register result it was sent with. */
export interface SubmittedRegister {
  /** What the submission recorded of the register (revision N's snapshot). */
  readonly snapshot: RegisterSnapshot;
  /** When revision N was submitted. */
  readonly submittedAt: Temporal.Instant;
}

/**
 * Whether an `active` result was judged against the content of pending revision N: the very result
 * the submission relied on (same instant as the snapshot), or one obtained after the submission.
 */
function judgedAgainstSubmission(
  check: RegisterCheck,
  { snapshot, submittedAt }: SubmittedRegister,
): boolean {
  return (
    (snapshot.outcome === 'active' &&
      snapshot.checkedAt !== null &&
      snapshot.checkedAt.equals(check.checkedAt)) ||
    Temporal.Instant.compare(check.checkedAt, submittedAt) >= 0
  );
}

/** A register state with the reason of a `stale` one. */
export interface RegisterStanding {
  readonly state: RegisterState;
  readonly staleReason: RegisterStaleReason | null;
}

/**
 * Where a result stands for the reviewer of pending revision N. The submission itself raises the
 * file's version and `lastChangedAt`, so `registerStateOf` with those of the file would call the
 * result it was sent with out of date. The draft is frozen to N's content, so the submission is
 * the measure here, as it is in `registerGuard`: the page and the decision agree.
 */
export function registerStandingOfPending(
  check: RegisterCheck | null,
  submitted: SubmittedRegister,
  now: Temporal.Instant,
  maxResultAgeDays: number,
): RegisterStanding {
  if (check === null) return { state: 'not-performed', staleReason: null };
  if (check.definiteNegativeAt !== null) return { state: 'negative', staleReason: null };
  if (check.outcome !== 'active') return { state: 'unavailable', staleReason: null };
  if (!isFresh(check, now, maxResultAgeDays)) return { state: 'stale', staleReason: 'aged' };
  return judgedAgainstSubmission(check, submitted)
    ? { state: 'active', staleReason: null }
    : { state: 'stale', staleReason: 'draft-changed' };
}

/**
 * The register guard of every approval (design 3.4; 7.3 unit 1). Read on the server, never from
 * the page (Hassan L3), and fail closed:
 *
 * - a revision without an identifier (the Market asks for none) has nothing to check;
 * - a definite negative of the stored result refuses, whatever was recorded by hand (sticky, AC 31);
 * - a manual check that read `active` lets it through while it is younger than the maximum age;
 *   one that read a negative refuses;
 * - with no manual check, only an `active` result passes, still within the maximum age now, and
 *   only when it was judged against revision N's content: the very result the submission relied
 *   on (same instant as the snapshot), or one obtained after the submission (a reviewer's re-check;
 *   the draft is frozen to N's content while N is pending). Anything else (no lookup,
 *   `unavailable`, aged, a result older than the submission it did not back) needs a manual check
 *   (AC 32).
 */
export function registerGuard(input: RegisterGuardInput): Result<void, RegisterGuardRefused> {
  if (!input.hasIdentifier) return ok(undefined);
  const { check, manual, snapshot } = input;
  if (
    check !== null &&
    (check.definiteNegativeAt !== null ||
      check.outcome === 'not-found' ||
      check.outcome === 'cancelled')
  ) {
    return err({ code: 'review.register-negative' });
  }
  const maxAge = input.lookupMaxResultAgeDays;
  if (manual !== null) {
    if (manual.observed !== 'active') return err({ code: 'review.register-negative' });
    // A reading by hand ages like a lookup result (Hassan on 7a-decide): past the Market's maximum
    // result age, or MANUAL_CHECK_MAX_AGE_DAYS where the Market has no lookup, it is read again.
    const limit = maxAge ?? MANUAL_CHECK_MAX_AGE_DAYS;
    return Temporal.Instant.compare(manual.recordedAt.add({ hours: 24 * limit }), input.now) > 0
      ? ok(undefined)
      : err({ code: 'review.manual-register-check-required' });
  }
  if (
    maxAge !== null &&
    check !== null &&
    check.outcome === 'active' &&
    judgedAgainstSubmission(check, { snapshot, submittedAt: input.submittedAt }) &&
    isFresh(check, input.now, maxAge)
  ) {
    return ok(undefined);
  }
  return err({ code: 'review.manual-register-check-required' });
}
