import type { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { IdentifierIndexKey } from './business-identifier';
import type { RegisterCheck } from './register-check';

// Whether a seller's tax period is settled (ADR-0073 decisions 3.1 and 3.3; tax section PR 0.5). Pure
// rules; nothing reads them to open or close a shop yet (PR 0.6).

/** What one check says about one period. A register that does not say is never a match. */
export const TAX_CHECK_RESULTS = ['matches', 'differs', 'not-checked'] as const;
export type TaxCheckResult = (typeof TAX_CHECK_RESULTS)[number];

export const TAX_SETTLERS = ['register', 'admin'] as const;
export type TaxSettler = (typeof TAX_SETTLERS)[number];

/** The standing of one period for one business number. */
export interface TaxRegistrationStanding {
  /** At sign-up the id of the submitted revision, which the first period then takes. */
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly identifierIndex: IdentifierIndexKey;
  readonly settled: { readonly at: Temporal.Instant; readonly by: TaxSettler } | null;
  /** What the register said when an admin confirmed: the same answer again is nothing new. */
  readonly confirmedAgainst: boolean | null;
  /** The first check that differed and the deadline stored with it. */
  readonly difference: {
    readonly since: Temporal.Instant;
    readonly deadline: Temporal.Instant;
  } | null;
  readonly lastCheck: { readonly result: TaxCheckResult; readonly at: Temporal.Instant } | null;
  /** 0 while it was never stored. */
  readonly version: number;
}

/**
 * How long a seller has to settle a new difference. The days become a setting with PR 1.1; a stored
 * deadline never moves with it.
 */
export const TAX_DIFFERENCE_DAYS = 14;

const sameNumber = (a: IdentifierIndexKey, b: IdentifierIndexKey): boolean =>
  Buffer.from(a).equals(Buffer.from(b));

/** A standing with nothing known yet. */
export const newStanding = (
  periodId: Id<'TaxRegistrationPeriod'>,
  identifierIndex: IdentifierIndexKey,
  version = 0,
): TaxRegistrationStanding => ({
  periodId,
  identifierIndex,
  settled: null,
  confirmedAgainst: null,
  difference: null,
  lastCheck: null,
  version,
});

/**
 * The stored standing as it counts for the number the seller has now: another number means that
 * nothing is settled, and the next write starts over (ADR-0073 decision 3.1).
 */
export function standingFor(
  stored: TaxRegistrationStanding | null,
  periodId: Id<'TaxRegistrationPeriod'>,
  identifierIndex: IdentifierIndexKey,
): TaxRegistrationStanding {
  if (stored === null) return newStanding(periodId, identifierIndex);
  return sameNumber(stored.identifierIndex, identifierIndex)
    ? stored
    : newStanding(periodId, identifierIndex, stored.version);
}

/** What the register's answer says about the seller's own. Only the answer counts, never the date. */
export const taxCheckResult = (register: boolean | null, registered: boolean): TaxCheckResult =>
  register === null ? 'not-checked' : register === registered ? 'matches' : 'differs';

/**
 * The standing after one check. A match settles it and clears a deadline. The first check that
 * differs stores the deadline; later ones, whatever they say, neither move nor clear it. A
 * difference an admin has confirmed against is known, so it opens no deadline; it becomes new again
 * after the register once agreed. "Not checked" changes nothing but the time of the check.
 */
export function standingAfterCheck(
  standing: TaxRegistrationStanding,
  check: { readonly register: boolean | null; readonly registered: boolean },
  now: Temporal.Instant,
): TaxRegistrationStanding {
  const result = taxCheckResult(check.register, check.registered);
  const next = { ...standing, lastCheck: { result, at: now }, version: standing.version + 1 };
  if (result === 'matches') {
    return {
      ...next,
      settled: { at: now, by: 'register' },
      confirmedAgainst: null,
      difference: null,
    };
  }
  const known = standing.confirmedAgainst !== null && standing.confirmedAgainst === check.register;
  if (result === 'not-checked' || known || standing.difference !== null) return next;
  return {
    ...next,
    difference: { since: now, deadline: now.add({ hours: 24 * TAX_DIFFERENCE_DAYS }) },
  };
}

/** The standing after an admin's evidenced confirmation; `register` is its latest known answer. */
export const standingAfterConfirmation = (
  standing: TaxRegistrationStanding,
  register: boolean | null,
  now: Temporal.Instant,
): TaxRegistrationStanding => ({
  ...standing,
  settled: { at: now, by: 'admin' },
  confirmedAgainst: register,
  difference: null,
  version: standing.version + 1,
});

/** Where a period stands, for the page. */
export const TAX_STANDING_STATES = ['settled', 'differs', 'not-checked'] as const;
export type TaxStandingState = (typeof TAX_STANDING_STATES)[number];

export const standingStateOf = (standing: TaxRegistrationStanding): TaxStandingState =>
  standing.difference !== null ? 'differs' : standing.settled !== null ? 'settled' : 'not-checked';

/**
 * What the register is known to say about the registration, from the stored check of the number. A
 * check older than the stored answer only kept its flag: a difference is then the other answer, and
 * no flag stays unknown, because a hidden answer raised none either.
 */
export function registerTaxAnswerOf(
  check: Pick<RegisterCheck, 'outcome' | 'mismatches' | 'tax'> | null,
  registered: boolean | null,
): boolean | null {
  if (check === null || check.outcome !== 'active') return null;
  if (check.tax.registered !== null) return check.tax.registered;
  return registered !== null && check.mismatches.includes('indirect-tax-registration')
    ? !registered
    : null;
}

/**
 * Whether a difference holds the approval of a submitted application (ADR-0073 decision 3.3): the
 * register gave the other answer, at the submission or since, and neither a later match nor an
 * admin's confirmation for this submission and number took that back. A confirmation covers the
 * register's answer it was given against, or its silence, and never a different one that came later.
 * A register that did not answer never holds it.
 */
export function holdsApproval(input: {
  readonly registered: boolean | null;
  /** The standing under the revision's id, already read for the revision's number. */
  readonly standing: TaxRegistrationStanding | null;
  /** The register differed when the application was sent in. */
  readonly differedAtSubmission: boolean;
  readonly check: Pick<RegisterCheck, 'outcome' | 'mismatches' | 'tax'> | null;
}): boolean {
  const { registered, standing, differedAtSubmission, check } = input;
  if (registered === null) return false;
  const register = registerTaxAnswerOf(check, registered);
  const confirmed = standing?.settled?.by === 'admin' && standing.difference === null;
  if (confirmed && (register === null || register === standing.confirmedAgainst)) return false;
  if (register !== null) return register !== registered;
  if (standing !== null && (standing.settled !== null || standing.difference !== null)) {
    return standing.difference !== null;
  }
  return differedAtSubmission;
}
