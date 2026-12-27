import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

/**
 * The result of one register lookup for one file and one identifier value (sellers design 3.4,
 * 7.7; data design 3.4). The register is named only by Market configuration; this file knows no
 * register, no Market and no country. Outcome, flags and instants are results, not business
 * values, so they are kept in clear (Q-M8); the register's own values are never kept here.
 */

/** What the register answered. `not-performed` is the absence of a row, not an outcome. */
export const REGISTER_OUTCOMES = ['active', 'not-found', 'cancelled', 'unavailable'] as const;
export type RegisterOutcome = (typeof REGISTER_OUTCOMES)[number];

/** The values that differed from the draft; for the reviewer only (design 7.7). */
export const REGISTER_MISMATCHES = [
  'business-name',
  'indirect-tax-registration',
  'postcode',
] as const;
export type RegisterMismatch = (typeof REGISTER_MISMATCHES)[number];

/** Who asked: the seller on the file, a reviewer's re-lookup, or the periodic job (slice 11). */
export const REGISTER_CHECKERS = ['seller', 'reviewer', 'job'] as const;
export type RegisterCheckerKind = (typeof REGISTER_CHECKERS)[number];

export interface RegisterChecker {
  readonly kind: RegisterCheckerKind;
  /** Set if and only if the kind is not `job` (data design 3.4). */
  readonly accountId: Id<'Account'> | null;
}

/**
 * What the register said about the indirect-tax registration (ADR-0073 decision 3.1): `registered`
 * is null when it did not say (a hidden status, or no active answer), and so in checks stored before
 * it was kept; never a match. The register's own start date only comes with a yes.
 */
export interface RegisterTaxAnswer {
  readonly registered: boolean | null;
  readonly registeredFrom: Temporal.PlainDate | null;
}

export const NO_REGISTER_TAX_ANSWER: RegisterTaxAnswer = Object.freeze({
  registered: null,
  registeredFrom: null,
});

/** The latest result for a (file, identifier value). */
export interface RegisterCheck {
  readonly outcome: RegisterOutcome;
  /** Only ever non-empty for an `active` outcome. */
  readonly mismatches: readonly RegisterMismatch[];
  readonly tax: RegisterTaxAnswer;
  /**
   * The first definite negative for this value, kept while later answers are `unavailable`
   * (AC 31: sticky). A later `active` answer clears it.
   */
  readonly definiteNegativeAt: Temporal.Instant | null;
  readonly checkedAt: Temporal.Instant;
  readonly checkedBy: RegisterChecker;
  /**
   * The `seller_files.version` the comparison read the draft at (slice 5; Hassan M1 residual).
   * Instants cannot tell two edits of one millisecond apart, or an edit that commits after the
   * write unit's re-read; the version can. An `active` result is current only while the file is
   * still at this version.
   */
  readonly comparedFileVersion: number;
  /**
   * The keyed hash of the registered name that was shown to the Owner with this answer and is not
   * confirmed (ADR-0071 decision 3.4); null when none was shown. Never the name.
   */
  readonly shownNameHash?: Uint8Array | null;
}

const isNegative = (outcome: RegisterOutcome): boolean =>
  outcome === 'not-found' || outcome === 'cancelled';

/**
 * The row to write after one lookup, given the previous row of the same value, if any. Enforces
 * the CHECKs of the table in the domain: mismatches only on `active`; a negative outcome carries
 * its mark; the job checker has no account and every other checker has one. A later
 * `unavailable` keeps the previous mark (AC 31); a negative keeps the earlier mark; an `active`
 * answer clears it.
 */
export function registerCheckAfter(
  previous: RegisterCheck | null,
  outcome: RegisterOutcome,
  mismatches: readonly RegisterMismatch[],
  now: Temporal.Instant,
  by: RegisterChecker,
  comparedFileVersion: number,
  tax: RegisterTaxAnswer = NO_REGISTER_TAX_ANSWER,
): RegisterCheck {
  if (!Number.isSafeInteger(comparedFileVersion) || comparedFileVersion < 1) {
    throw new TypeError('registerCheckAfter: the compared file version is a positive integer');
  }
  if (!(REGISTER_OUTCOMES as readonly string[]).includes(outcome)) {
    throw new TypeError('registerCheckAfter: unknown outcome');
  }
  if (mismatches.length > 0 && outcome !== 'active') {
    throw new TypeError('registerCheckAfter: mismatches only on an active outcome');
  }
  if (
    mismatches.some((flag) => !(REGISTER_MISMATCHES as readonly string[]).includes(flag)) ||
    new Set(mismatches).size !== mismatches.length
  ) {
    throw new TypeError('registerCheckAfter: unknown or repeated mismatch flag');
  }
  if (
    (tax.registered !== null && outcome !== 'active') ||
    (tax.registeredFrom !== null && tax.registered !== true)
  ) {
    throw new TypeError('registerCheckAfter: a tax answer the outcome cannot carry');
  }
  if ((by.kind === 'job') !== (by.accountId === null)) {
    throw new TypeError('registerCheckAfter: only the job has no account');
  }
  const mark =
    outcome === 'active'
      ? null
      : (previous?.definiteNegativeAt ?? (isNegative(outcome) ? now : null));
  return {
    outcome,
    mismatches: [...mismatches],
    tax,
    definiteNegativeAt: mark,
    checkedAt: now,
    checkedBy: by,
    comparedFileVersion,
  };
}

/**
 * Whether a reviewer's re-lookup replaces the stored result (design 7.7): every answer of the
 * register does; "could not be reached" says nothing about the business, so it never takes the
 * place of an earlier answer, only of nothing or of an earlier "could not be reached".
 */
export const replacesOnRelookup = (
  existing: RegisterCheck | null,
  outcome: RegisterOutcome,
): boolean => outcome !== 'unavailable' || existing === null || existing.outcome === 'unavailable';

/**
 * Where a file's current identifier stands against the register (design 3.4). `stale` is an
 * `active` result older than the maximum age, or one that was checked before the draft last
 * changed (the comparison skips a field that was empty and the seller may have filled it in
 * since; Hassan M1): it counts as `not-performed` for approval. A
 * definite negative never ages: it ends only with a successful lookup or a new value.
 */
export const REGISTER_STATES = [
  'not-performed',
  'active',
  'negative',
  'unavailable',
  'stale',
] as const;
export type RegisterState = (typeof REGISTER_STATES)[number];

function assertMaxAgeDays(days: number): void {
  if (!Number.isSafeInteger(days) || days < 1) {
    throw new RangeError('The register maximum result age is a positive whole number of days');
  }
}

/** Whether an `active` result of this instant is still within `maxResultAgeDays` at `now`. */
export function isFresh(
  check: RegisterCheck,
  now: Temporal.Instant,
  maxResultAgeDays: number,
): boolean {
  assertMaxAgeDays(maxResultAgeDays);
  const expires = check.checkedAt.add({ hours: maxResultAgeDays * 24 });
  return Temporal.Instant.compare(now, expires) <= 0;
}

/** Why an `active` result is `stale`: it aged out, or the draft changed after the check. */
export type RegisterStaleReason = 'aged' | 'draft-changed';

/**
 * The draft changed after the check: the file's `lastChangedAt` is later than the result's
 * `checkedAt`, or the file is no longer at the version the comparison read (slice 5, Hassan M1
 * residual: the version catches an edit in the same millisecond and one that commits after the
 * write unit's re-read, which the instants cannot). Any saved change counts: the comparison ran
 * on the draft as it was then, and a field it skipped for being empty is not known to match.
 * Fail closed: any difference of version, a later one or an earlier one, is a change.
 */
export function draftChangedSince(
  check: RegisterCheck,
  fileChangedAt: Temporal.Instant,
  fileVersion: number,
): boolean {
  return (
    Temporal.Instant.compare(fileChangedAt, check.checkedAt) > 0 ||
    check.comparedFileVersion !== fileVersion
  );
}

/** The reason an `active` result is stale, or null when it is current (or not `active`). */
export function staleReasonOf(
  check: RegisterCheck | null,
  now: Temporal.Instant,
  maxResultAgeDays: number,
  fileChangedAt: Temporal.Instant,
  fileVersion: number,
): RegisterStaleReason | null {
  assertMaxAgeDays(maxResultAgeDays);
  if (check === null || check.definiteNegativeAt !== null || check.outcome !== 'active') {
    return null;
  }
  if (!isFresh(check, now, maxResultAgeDays)) return 'aged';
  return draftChangedSince(check, fileChangedAt, fileVersion) ? 'draft-changed' : null;
}

export function registerStateOf(
  check: RegisterCheck | null,
  now: Temporal.Instant,
  maxResultAgeDays: number,
  fileChangedAt: Temporal.Instant,
  fileVersion: number,
): RegisterState {
  assertMaxAgeDays(maxResultAgeDays);
  if (check === null) return 'not-performed';
  if (check.definiteNegativeAt !== null) return 'negative';
  if (check.outcome === 'unavailable') return 'unavailable';
  return staleReasonOf(check, now, maxResultAgeDays, fileChangedAt, fileVersion) === null
    ? 'active'
    : 'stale';
}

/**
 * Where the identifier stands while the Market asks no register: no adapter, the check switched off, or
 * its key taken away. A definite negative the register gave before still counts (AC 31: it ends only
 * with a successful lookup or a new value); an earlier `active` does not.
 */
export const registerStateWithoutLookup = (check: RegisterCheck | null): RegisterState =>
  check !== null && check.definiteNegativeAt !== null ? 'negative' : 'not-performed';

/** A definite negative closes the submission (AC 31); every other state lets it through (AC 32). */
export const blocksSubmit = (state: RegisterState): boolean => state === 'negative';

/**
 * Whether approval is blocked on this state (AC 31, AC 32): a negative always; not-performed,
 * unavailable and stale until a recorded manual register check exists. The caller reads the
 * state of (seller, revision N's identifier index) on the server.
 */
export function blocksApproval(state: RegisterState, manualCheckRecorded: boolean): boolean {
  if (state === 'active') return false;
  if (state === 'negative') return true;
  return !manualCheckRecorded;
}

/**
 * What the seller is told (brief s5: never "verified", no register value, no mismatch flag, one
 * message for not found and cancelled). Null: say nothing (not asked, or the result is out of
 * date).
 */
export type SellerRegisterResult = 'matched' | 'not-matched' | 'could-not-be-checked';

export function sellerRegisterResultOf(state: RegisterState): SellerRegisterResult | null {
  switch (state) {
    case 'active':
      return 'matched';
    case 'negative':
      return 'not-matched';
    case 'unavailable':
      return 'could-not-be-checked';
    case 'not-performed':
    case 'stale':
      return null;
  }
}
