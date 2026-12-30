import type { Temporal } from '@mondapac/shared-kernel';
import type { TaxRegistrationStanding } from './tax-registration-standing';

// Whether an approved seller is closed for buying until its indirect-tax registration is settled
// (ADR-0073 decision 3; tax section PR 0.6). Pure rules. Closed for buying is not closed for
// business: the seller stays approved, prepares products and is paid for the orders it has.
// What a later difference with the register does to a settled seller is a value of the Market: it warns
// (the lawyer's answer of 26 Dec 2026, decision 3.8) or closes after its deadline.

export const BUYING_CLOSED_REASONS = [
  /** No tax period is in force: nobody knows whether the seller is registered. */
  'no-answer',
  /** Neither the register nor an admin ever confirmed the answer for the number the seller has. */
  'not-settled',
  /** Settled, a later check differs, its deadline has passed, and the Market closes for that. */
  'difference-overdue',
  /** Not registered, while the tax adviser's answer about such sellers is not confirmed. */
  'not-registered',
] as const;
/** Why the state of its tax registration closes a seller. */
export type BuyingClosedReason = (typeof BUYING_CLOSED_REASONS)[number];

/** A new version of the Seller terms was not accepted in time (`terms-request.ts`). */
export const TERMS_NOT_ACCEPTED = 'terms-not-accepted';
/** The seller has paid orders and no payout account, and its days are over (`payout-account-case.ts`). */
export const NO_PAYOUT_ACCOUNT = 'no-payout-account';
/** Every reason a seller can be closed for buying: what the sweep keeps, never shown to buyers. */
export const BUYING_GATE_REASONS = [
  ...BUYING_CLOSED_REASONS,
  TERMS_NOT_ACCEPTED,
  NO_PAYOUT_ACCOUNT,
] as const;
export type BuyingGateReason = (typeof BUYING_GATE_REASONS)[number];

/** What the gate knows of a seller: the period in force and its standing for the number of today. */
export interface BuyingGateFacts {
  readonly registered: boolean;
  /** Null: no check and no admin ever wrote one, or the seller has no business number. */
  readonly standing: Pick<TaxRegistrationStanding, 'settled' | 'difference'> | null;
}

/** The answers the rules need from outside `sellers`' own rows. */
export interface BuyingGateRules {
  readonly unregisteredMaySell: boolean;
  /** Whether an overdue difference closes a settled seller; false: it only warns. */
  readonly differenceCloses: boolean;
}

/** Why the seller is closed for buying at `now`; null when it is open. */
export function buyingClosedReason(
  facts: BuyingGateFacts | null,
  now: Temporal.Instant,
  rules: BuyingGateRules,
): BuyingClosedReason | null {
  if (facts === null) return 'no-answer';
  const { registered, standing } = facts;
  if (standing === null || standing.settled === null) return 'not-settled';
  if (rules.differenceCloses && registerDifferenceOf(facts, now)?.overdue === true) {
    return 'difference-overdue';
  }
  return registered || rules.unregisteredMaySell ? null : 'not-registered';
}

/** The register contradicts the seller's answer and nobody settled it. */
export interface RegisterDifference {
  readonly settleBy: Temporal.Instant;
  /** `settleBy` has passed. */
  readonly overdue: boolean;
}

export function registerDifferenceOf(
  facts: BuyingGateFacts | null,
  now: Temporal.Instant,
): RegisterDifference | null {
  const settleBy = facts?.standing?.difference?.deadline ?? null;
  return settleBy === null
    ? null
    : { settleBy, overdue: now.epochMilliseconds >= settleBy.epochMilliseconds };
}
