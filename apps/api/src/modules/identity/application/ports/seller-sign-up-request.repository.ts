import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerSignUpRequest } from '../../domain/seller-sign-up-request';

/** Who holds a request: the reference it was made with, or the browser that opened it. */
export interface SellerSignUpHolder {
  readonly kind: 'reference' | 'browser';
  readonly hash: Uint8Array;
}

/**
 * The seller sign-up requests of `identity` (ADR-0071 decision 6): one row per address and Market.
 * Every method runs in the caller's open unit and takes the `MarketContext` only. A request changes
 * only by single guarded statements; only hashes of its secrets are ever passed in.
 */
export interface SellerSignUpRequestRepository {
  /** The current request of this address in this Market, or null. */
  findByEmail(market: MarketContext, emailNormalized: string): Promise<SellerSignUpRequest | null>;

  /** The request this browser opened, in this Market, or null. */
  findByBrowserTokenHash(
    market: MarketContext,
    browserTokenHash: Uint8Array,
  ): Promise<SellerSignUpRequest | null>;

  findById(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
  ): Promise<SellerSignUpRequest | null>;

  /**
   * Stores a new request with its one holder, replacing the address's earlier one in the same
   * statement: the older reference, cookie and code stop working. `latest` is the earlier one as the
   * caller read it. False, and nothing stored, when it was replaced or verified since.
   */
  replace(
    market: MarketContext,
    request: SellerSignUpRequest,
    holder: SellerSignUpHolder,
    latest: SellerSignUpRequest | null,
  ): Promise<boolean>;

  /**
   * The single use of a reference: one guarded statement that clears it and stores the browser
   * token's hash in its place, only while unexpired at `now`. True when it did.
   */
  open(
    market: MarketContext,
    referenceHash: Uint8Array,
    browserTokenHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /** Stores the mailed code's keyed hash: only while unmailed, unverified and unexpired. */
  storeCode(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    codeHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Reserves one check before the code is compared (HF1): only while mailed, unverified, unexpired
   * and below `maxAttempts`, so concurrent checks never get more than that between them.
   */
  reserveAttempt(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    maxAttempts: number,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /** Whether the presented code's keyed hash is the stored one (constant-time). */
  codeMatches(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    codeHash: Uint8Array,
  ): Promise<boolean>;

  /** Sets `verified_at` only while unverified and unexpired. True when it did. */
  markVerified(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /** Sets `completed_at` only while verified and not completed: the single use of the request. */
  markCompleted(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Deletes requests that can no longer be used (the hourly purge): completed ones, and those whose
   * code ended, or was entered, before `windowStartedBefore` (now less the password window).
   */
  purgeExpired(market: MarketContext, windowStartedBefore: Temporal.Instant): Promise<number>;
}

/** Nest token of the {@link SellerSignUpRequestRepository}. */
export const SELLER_SIGN_UP_REQUEST_REPOSITORY = Symbol('SELLER_SIGN_UP_REQUEST_REPOSITORY');
