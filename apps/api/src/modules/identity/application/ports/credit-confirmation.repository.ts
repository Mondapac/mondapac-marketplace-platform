import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CreditConfirmationCode } from '../../domain/credit-confirmation';

/** What a credit check reads of a customer account. */
export interface CustomerSignInState {
  readonly active: boolean;
  readonly emailVerified: boolean;
  /** The last change of the sign-in details; null when none is recorded. */
  readonly signInChangedAt: Temporal.Instant | null;
}

/**
 * The buyer's fresh confirmation before spending store credit (marketing 3.1e): the codes, and the
 * instant the account's sign-in details last changed. Every method runs in the caller's open unit.
 * A code changes only by single guarded statements; only its hash is ever passed in.
 */
export interface CreditConfirmationRepository {
  /** Null when there is no such customer account in this Market. */
  signInStateOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<CustomerSignInState | null>;

  /**
   * Call in the unit of every change of a customer's sign-in details (password, email, provider).
   * It records the instant that starts the lock and removes every confirmation and open code of
   * the account, in every session. The write takes the account's row lock, so a code checked at
   * the same moment waits for it and then finds nothing.
   */
  recordSignInChange(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void>;

  findBySession(
    market: MarketContext,
    sessionId: Id<'Session'>,
  ): Promise<CreditConfirmationCode | null>;

  findById(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
  ): Promise<CreditConfirmationCode | null>;

  /** Stores a request in place of the session's earlier one. The caller holds the account lock. */
  replace(market: MarketContext, code: CreditConfirmationCode): Promise<void>;

  /** Stores the mailed code's hash, only while unmailed and unexpired. True when it did. */
  storeCode(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
    codeHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /** Counts one check before the comparison, only while mailed, unexpired and below the limit. */
  reserveAttempt(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
    maxAttempts: number,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /** Whether this is the stored hash (constant time); false when no code was mailed. */
  codeMatches(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
    codeHash: Uint8Array,
  ): Promise<boolean>;

  /** Removes a used request. True for the one caller that removed it. */
  remove(market: MarketContext, id: Id<'CreditConfirmationCode'>): Promise<boolean>;

  /** Removes the requests that expired before `before` (the hourly purge). */
  purgeExpired(market: MarketContext, before: Temporal.Instant): Promise<number>;
}

export const CREDIT_CONFIRMATION_REPOSITORY = Symbol('CREDIT_CONFIRMATION_REPOSITORY');
