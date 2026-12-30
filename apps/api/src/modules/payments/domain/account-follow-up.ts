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

/** What `sellers` needs of it (lawyer's answer 8): who still has to do something, and who does not. */
export type AccountStanding = 'present' | 'checking' | 'missing';

export function accountStandingOf(account: FollowUpFacts | null): AccountStanding {
  // A bank change that waits is still an account; a refused seller has none.
  if (account?.status === 'enabled') return 'present';
  return sellerHasToAct(account) || account?.status === 'rejected' ? 'missing' : 'checking';
}

const sellerHasToAct = (account: FollowUpFacts | null): boolean =>
  account === null ||
  account.status === 'not-started' ||
  account.requirementsDue > 0 ||
  account.requirementsPastDue;

export function followUpState(
  account: FollowUpFacts | null,
  remindedToday: boolean,
  now: Temporal.Instant,
): FollowUpState {
  if (account?.status === 'rejected') return 'rejected';
  if (account?.status === 'enabled') {
    return isCoolingOff(account.coolingOffUntil, now) ? 'cooling-off' : 'ready';
  }
  if (!sellerHasToAct(account)) return 'in-review';
  return remindedToday ? 'reminded-today' : 'remindable';
}
