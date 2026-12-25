import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/**
 * A keyed one-way hash of a sign-in address (marketing 3.2, R22). It says that two addresses are
 * the same, only to somebody who holds the key; the address cannot be read from it.
 */
export interface EmailMark {
  readonly keyVersion: number;
  readonly hmac: Uint8Array;
}

/** Every key version there can be (`IDENTITY_EMAIL_MARK_HMAC_KEY_K1` to `K3`). */
export const EMAIL_MARK_KEY_VERSIONS: readonly number[] = [1, 2, 3];

/** The key ring the marks are made with. */
export interface EmailMarkKeys {
  /** The versions a key is set for. */
  readonly versions: readonly number[];
  /** The mark under the current key; null when no key is set. */
  current(market: MarketContext, emailNormalized: string): EmailMark | null;
  /** The mark under every key that is set. */
  all(market: MarketContext, emailNormalized: string): readonly EmailMark[];
}

/**
 * The rows of `identity.email_marks`. One of a living account's former addresses names the account;
 * once the account is erased the row names nobody and only has an expiry.
 */
export interface EmailMarkRepository {
  keep(market: MarketContext, accountId: Id<'Account'>, mark: EmailMark): Promise<void>;
  /** The marks of the former addresses of a living account. */
  ofAccount(market: MarketContext, accountId: Id<'Account'>): Promise<readonly EmailMark[]>;
  /**
   * Cuts the account's marks from the account, in the unit that erases it. A mark of another key
   * version than `versions` can never be recognised again, so it is deleted.
   */
  cutFrom(
    market: MarketContext,
    accountId: Id<'Account'>,
    versions: readonly number[],
    expiresAt: Temporal.Instant,
  ): Promise<void>;
  /** Whether an erased account had one of these, not expired at `now`. */
  anyErased(
    market: MarketContext,
    marks: readonly EmailMark[],
    now: Temporal.Instant,
  ): Promise<boolean>;
  /** Whether an erased account's mark, not expired at `now`, was made with one of these keys. */
  anyErasedUnder(
    market: MarketContext,
    versions: readonly number[],
    now: Temporal.Instant,
  ): Promise<boolean>;
  purgeExpired(market: MarketContext, now: Temporal.Instant): Promise<number>;
}

export const EMAIL_MARKS = Symbol('IDENTITY_EMAIL_MARKS');
