import type { Temporal } from '@mondapac/shared-kernel';
import type { TaxRegistrationStanding } from './tax-registration-standing';

// Whether an approved seller is closed for buying until its indirect-tax registration is settled
// (ADR-0073 decision 3; tax section PR 0.6). Pure rules. Closed for buying is not closed for
// business: the seller stays approved, prepares products and is paid for the orders it has.
// A settled answer that the register contradicts later never closes a seller, however long it lasts:
// it only warns (the lawyer's answer of 26 Dec 2026, decision 3.8).

export const BUYING_CLOSED_REASONS = [
  /** No tax period is in force: nobody knows whether the seller is registered. */
  'no-answer',
  /** Neither the register nor an admin ever confirmed the answer for the number the seller has. */
  'not-settled',
  /** Not registered, while the tax adviser's answer about such sellers is not confirmed. */
  'not-registered',
] as const;
export type BuyingClosedReason = (typeof BUYING_CLOSED_REASONS)[number];

/** What the gate knows of a seller: the period in force and its standing for the number of today. */
export interface BuyingGateFacts {
  readonly registered: boolean;
  /** Null: no check and no admin ever wrote one, or the seller has no business number. */
  readonly standing: Pick<TaxRegistrationStanding, 'settled' | 'difference'> | null;
}

/** Why the seller is closed for buying; null when it is open. */
export function buyingClosedReason(
  facts: BuyingGateFacts | null,
  unregisteredMaySell: boolean,
): BuyingClosedReason | null {
  if (facts === null) return 'no-answer';
  const { registered, standing } = facts;
  if (standing === null || standing.settled === null) return 'not-settled';
  return registered || unregisteredMaySell ? null : 'not-registered';
}

/** The register contradicts the seller's answer and nobody settled it. A warning, never a closing. */
export interface RegisterDifference {
  readonly settleBy: Temporal.Instant;
  /** `settleBy` has passed: the warning gets stronger, and nothing else changes. */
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
