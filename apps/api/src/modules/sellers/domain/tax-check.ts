import type { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

// The open tax checks of approved sellers (tax section PR 1.2; ADR-0073 decision 3.3): what an admin has
// to look at because the business register contradicts the seller. Pure rules.

export const TAX_CHECK_PROBLEMS = [
  /** The register gives the other answer about the indirect-tax registration, and nobody settled it. */
  'differs',
  /** The register does not know the business number, or says that it is cancelled. */
  'not-active',
  /** The seller reported its registration itself (PR 4.1), and an admin has to look at it. */
  'reported',
] as const;
export type TaxCheckProblem = (typeof TAX_CHECK_PROBLEMS)[number];

/** The filter of the Sellers list: every open check, or one kind of it. */
export const TAX_CHECK_FILTERS = ['open', ...TAX_CHECK_PROBLEMS] as const;
export type TaxCheckFilter = (typeof TAX_CHECK_FILTERS)[number];

export interface OpenTaxCheck {
  readonly sellerId: Id<'Seller'>;
  readonly problem: TaxCheckProblem;
  /** The seller's answer in force; null when none is. */
  readonly registered: boolean | null;
  /** The register's answer; null when it gave none, as for a number that is not active. */
  readonly registerSays: boolean | null;
  /** When the check was opened. */
  readonly since: Temporal.Instant;
  /** The day the difference is to be settled by; null without one. */
  readonly settleBy: Temporal.Instant | null;
}

/** What is stored about one approved seller, for the number and the period it has now. */
export interface TaxCheckFacts {
  readonly sellerId: Id<'Seller'>;
  readonly registered: boolean | null;
  readonly difference: {
    readonly since: Temporal.Instant;
    readonly deadline: Temporal.Instant;
  } | null;
  readonly negativeSince: Temporal.Instant | null;
  /** When the seller sent the report that is still open. */
  readonly reportedAt: Temporal.Instant | null;
}

/** The open check of a seller, or null. A number that is not active comes first, then a report. */
export function openTaxCheckOf(facts: TaxCheckFacts): OpenTaxCheck | null {
  const { sellerId, registered, difference, negativeSince, reportedAt } = facts;
  if (negativeSince !== null) {
    return {
      sellerId,
      problem: 'not-active',
      registered,
      registerSays: null,
      since: negativeSince,
      settleBy: null,
    };
  }
  if (reportedAt !== null) {
    return {
      sellerId,
      problem: 'reported',
      registered,
      registerSays: difference === null || registered === null ? null : !registered,
      since: reportedAt,
      settleBy: difference?.deadline ?? null,
    };
  }
  if (difference === null || registered === null) return null;
  return {
    sellerId,
    problem: 'differs',
    registered,
    // A difference is only ever opened by the opposite answer.
    registerSays: !registered,
    since: difference.since,
    settleBy: difference.deadline,
  };
}

export const matchesTaxCheckFilter = (check: OpenTaxCheck, filter: TaxCheckFilter): boolean =>
  filter === 'open' || check.problem === filter;

export const isTaxCheckOverdue = (check: OpenTaxCheck, now: Temporal.Instant): boolean =>
  check.settleBy !== null && now.epochMilliseconds >= check.settleBy.epochMilliseconds;

/** The order of work: what has no day first, then the soonest day; the oldest breaks a tie. */
export function compareTaxChecks(a: OpenTaxCheck, b: OpenTaxCheck): number {
  const due = (check: OpenTaxCheck) => check.settleBy?.epochMilliseconds ?? -Infinity;
  const [dueA, dueB] = [due(a), due(b)];
  if (dueA !== dueB) return dueA < dueB ? -1 : 1;
  const since = a.since.epochMilliseconds - b.since.epochMilliseconds;
  return since !== 0 ? since : a.sellerId < b.sellerId ? -1 : 1;
}
