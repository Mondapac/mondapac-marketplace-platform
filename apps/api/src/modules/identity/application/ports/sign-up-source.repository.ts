import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SignUpSource } from '../../domain/sign-up-source';

/** One counted account of a day's page. */
export interface SignUpSourceRow extends SignUpSource {
  readonly accountId: Id<'Account'>;
}

/**
 * `identity.sign_up_sources`: at most one row per customer account, for at most 34 days, in the
 * caller's Market and unit. Rows also go with their account (cascade). Days are UTC days.
 */
export interface SignUpSourceRepository {
  /**
   * What the sign-up that made the account its own said: replaces what an earlier, unconfirmed one
   * said, and null keeps nothing.
   */
  put(
    market: MarketContext,
    accountId: Id<'Account'>,
    source: SignUpSource | null,
    day: Temporal.PlainDate,
  ): Promise<void>;
  /** The days after `after` and up to `until` (included) that have rows, oldest first, at most `limit`. */
  days(
    market: MarketContext,
    after: Temporal.PlainDate,
    until: Temporal.PlainDate,
    limit: number,
  ): Promise<Temporal.PlainDate[]>;
  /**
   * The rows of `day` whose account has a confirmed email, by account id after `after`, at most
   * `limit`: a password sign-up nobody confirmed is not a new customer.
   */
  confirmedOf(
    market: MarketContext,
    day: Temporal.PlainDate,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<SignUpSourceRow[]>;
  /** Deletes the rows of `day`, confirmed or not; answers how many went. */
  deleteDay(market: MarketContext, day: Temporal.PlainDate): Promise<number>;
  /** Deletes the rows of `until` and of every day before it; answers how many went. */
  purgeUntil(market: MarketContext, until: Temporal.PlainDate): Promise<number>;
}

export const SIGN_UP_SOURCE_REPOSITORY = Symbol('SIGN_UP_SOURCE_REPOSITORY');
