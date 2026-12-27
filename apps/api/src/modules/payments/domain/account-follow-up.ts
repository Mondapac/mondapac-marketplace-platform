import type { Temporal } from '@mondapac/shared-kernel';
import type { AccountStatus } from './connected-account';
import { isCoolingOff } from './payout-change';

/** What an admin can do about a seller's payout account that holds money back (accounting 2.2). */
export const FOLLOW_UP_STATES = [
  /** The seller has something to finish: a reminder helps. */
  'remindable',
  'reminded-today',
  /** Stripe is checking what the seller gave: nobody has anything to do. */
  'in-review',
  'rejected',
  'cooling-off',
  'ready',
] as const;
export type FollowUpState = (typeof FOLLOW_UP_STATES)[number];

/** What decides it; null when the seller never started an account. */
export interface FollowUpFacts {
  readonly status: AccountStatus;
  readonly requirementsDue: number;
  readonly requirementsPastDue: boolean;
  readonly coolingOffUntil: Temporal.Instant | null;
}

export function followUpState(
  account: FollowUpFacts | null,
  remindedToday: boolean,
  now: Temporal.Instant,
): FollowUpState {
  if (account?.status === 'rejected') return 'rejected';
  if (account?.status === 'enabled') {
    return isCoolingOff(account.coolingOffUntil, now) ? 'cooling-off' : 'ready';
  }
  const sellerHasToAct =
    account === null ||
    account.status === 'not-started' ||
    account.requirementsDue > 0 ||
    account.requirementsPastDue;
  if (!sellerHasToAct) return 'in-review';
  return remindedToday ? 'reminded-today' : 'remindable';
}
