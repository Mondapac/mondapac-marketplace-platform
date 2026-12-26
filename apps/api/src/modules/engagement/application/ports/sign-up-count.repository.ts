import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SignUpArm, SignUpStepEvent } from '../../domain/sign-up-count';

/**
 * `engagement.sign_up_counts`: the daily steps of the guest sign-up popup, per group of its
 * comparison test and screen class, in the caller's Market. Aggregate numbers only; runs inside the
 * caller's unit of work.
 */
export interface SignUpCountRepository {
  /**
   * Adds one to the step's counter in the row of its group and screen class on `day`, creating the
   * row on the first step of the day.
   */
  add(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    event: Pick<SignUpStepEvent, 'arm' | 'device' | 'step'>,
  ): Promise<void>;

  /** The `reached` steps of each group, added up from `from` to `to`, both days included. */
  reachedByArm(
    market: MarketContext,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<Readonly<Record<SignUpArm, number>>>;

  /** Deletes the Market's rows of days before `day`; answers how many went. */
  purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number>;
}

export const SIGN_UP_COUNT_REPOSITORY = Symbol('SIGN_UP_COUNT_REPOSITORY');
