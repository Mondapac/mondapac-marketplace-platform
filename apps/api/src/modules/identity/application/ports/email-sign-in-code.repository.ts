import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { EmailSignInCode } from '../../domain/email-sign-in-code';

/**
 * The sign-in code requests of `identity` (buyer sign-in phase 1): one row per address and
 * Market. Every method runs in the caller's open unit and takes the `MarketContext` only. A
 * request changes only by single guarded statements; neither the browser token nor the code is
 * ever passed in, only their hashes.
 */
export interface EmailSignInCodeRepository {
  /** The current request of this address in this Market, or null. */
  findByEmail(market: MarketContext, emailNormalized: string): Promise<EmailSignInCode | null>;

  /** The request whose browser-token hash is this one, in this Market, or null. */
  findByBrowserTokenHash(
    market: MarketContext,
    browserTokenHash: Uint8Array,
  ): Promise<EmailSignInCode | null>;

  findById(market: MarketContext, id: Id<'EmailSignInCode'>): Promise<EmailSignInCode | null>;

  /**
   * Stores a new request, replacing the address's earlier one in the same statement (a new code
   * voids the old one, design v3 section 8; the unique key on the address holds under races).
   */
  replace(
    market: MarketContext,
    code: EmailSignInCode,
    browserTokenHash: Uint8Array,
  ): Promise<void>;

  /**
   * Stores the keyed hash of the mailed code: only while the request is the same one, unmailed,
   * unverified and unexpired at `now`. True when it did.
   */
  storeCode(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    codeHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Reserves one check before the code is compared (HF1): one guarded statement that adds one only
   * while the request is mailed, unverified, unexpired at `now` and below `maxAttempts`. True when
   * it did; N concurrent checks never get more than `maxAttempts` between them.
   */
  reserveAttempt(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    maxAttempts: number,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Whether the presented code's keyed hash is the stored one (constant-time). False for a
   * request that has no code yet.
   */
  codeMatches(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    codeHash: Uint8Array,
  ): Promise<boolean>;

  /** Sets `verified_at` only while unverified and unexpired. True when it did. */
  markVerified(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Sets `completed_at` only while verified, not completed, and (when `notAfter` is given) not
   * later than it. True when it did: the single use of a verified request.
   */
  markCompleted(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    now: Temporal.Instant,
    notAfter: Temporal.Instant | null,
  ): Promise<boolean>;

  /**
   * Deletes requests that can no longer be used at `before`: unverified ones past their expiry,
   * verified ones past `verifiedBefore` (the end of the sign-up window), and completed ones (the
   * hourly purge).
   */
  purgeExpired(
    market: MarketContext,
    before: Temporal.Instant,
    verifiedBefore: Temporal.Instant,
  ): Promise<number>;
}

/** Nest token of the {@link EmailSignInCodeRepository}. */
export const EMAIL_SIGN_IN_CODE_REPOSITORY = Symbol('EMAIL_SIGN_IN_CODE_REPOSITORY');
