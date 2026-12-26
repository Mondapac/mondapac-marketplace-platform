import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  GuestSignUpGroup,
  SignUpGroupTotals,
  SignUpTestGroup,
} from '../../domain/guest-sign-ups';

/**
 * `reporting.guest_sign_up_days` (guest sign-up PR 1.2): the totals of a UTC day, written once and
 * never changed. Runs in the caller's unit.
 */
export interface GuestSignUpStore {
  /**
   * Writes the day's totals unless it has some; answers whether this call wrote them. A day that has
   * rows keeps them: a run that repeats or overlaps may see fewer accounts than the first one.
   */
  insertDay(
    market: MarketContext,
    day: Temporal.PlainDate,
    groups: readonly GuestSignUpGroup[],
    recordedAt: Temporal.Instant,
  ): Promise<boolean>;
  /**
   * The totals of the two groups of the test, added up over the days from `from` to `to`, both
   * included. Not hidden yet: only a use case that hides small groups may answer them.
   */
  totalsByGroup(
    market: MarketContext,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<Readonly<Record<SignUpTestGroup, SignUpGroupTotals>>>;
  /** Deletes the Market's rows of days before `day`; answers how many went. */
  purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number>;
}

export const GUEST_SIGN_UP_STORE = Symbol('reporting.GuestSignUpStore');
