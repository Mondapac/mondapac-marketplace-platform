import type { Temporal } from '@mondapac/shared-kernel';
import type { TaxRegistrationStanding } from './tax-registration-standing';

// Whether an approved seller is closed for buying until its indirect-tax registration is settled
// (ADR-0073 decision 3; tax section PR 0.6). Pure rules. Closed for buying is not closed for
// business: the seller stays approved, prepares products and is paid for the orders it has.

export const BUYING_CLOSED_REASONS = [
  /** No tax period is in force: nobody knows whether the seller is registered. */
  'no-answer',
  /** Neither the register nor an admin ever confirmed the answer for the number the seller has. */
  'not-settled',
  /** It was settled, a later check differs, and the deadline stored with that check has passed. */
  'difference-overdue',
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

/** Why the seller is closed for buying at `now`; null when it is open. */
export function buyingClosedReason(
  facts: BuyingGateFacts | null,
  now: Temporal.Instant,
  unregisteredMaySell: boolean,
): BuyingClosedReason | null {
  if (facts === null) return 'no-answer';
  const { registered, standing } = facts;
  if (standing === null || standing.settled === null) return 'not-settled';
  const deadline = standing.difference?.deadline ?? null;
  if (deadline !== null && now.epochMilliseconds >= deadline.epochMilliseconds) {
    return 'difference-overdue';
  }
  return registered || unregisteredMaySell ? null : 'not-registered';
}

/** When an open seller closes by itself if nobody settles the difference; null when it does not. */
export const buyingClosesAt = (facts: BuyingGateFacts | null): Temporal.Instant | null =>
  facts?.standing?.settled == null ? null : (facts.standing.difference?.deadline ?? null);
