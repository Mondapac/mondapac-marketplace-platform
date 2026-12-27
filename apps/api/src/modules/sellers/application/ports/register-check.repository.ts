import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import type {
  RegisterChecker,
  RegisterCheck,
  RegisterMismatch,
  RegisterOutcome,
  RegisterTaxAnswer,
} from '../../domain/register-check';

/** One lookup's answer, ready to be recorded (the sticky rule is applied by the repository). */
export interface RegisterCheckWrite {
  readonly outcome: RegisterOutcome;
  readonly mismatches: readonly RegisterMismatch[];
  /** What the register said about the indirect-tax registration; left out when it did not say. */
  readonly tax?: RegisterTaxAnswer;
  readonly checkedAt: Temporal.Instant;
  readonly checkedBy: RegisterChecker;
  /**
   * The `seller_files.version` the comparison read the draft at; stored with the result so that
   * it is current only for that version (slice 5, Hassan M1 residual). A positive integer.
   */
  readonly comparedFileVersion: number;
  /** The keyed hash of the registered name shown with this answer; left out when none was shown. */
  readonly shownNameHash?: Uint8Array | null;
}

/**
 * The store of register results (sellers data design 3.4): one row per file and identifier
 * value, a primary key probe either way. Every method runs in the open unit of the use case. The
 * row of a value is never shared across sellers (design 7.7: no cross-seller cache).
 */
export interface RegisterCheckRepository {
  /** The result for this file and value, or null: a seller of another Market is null (AC 1). */
  find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
  ): Promise<RegisterCheck | null>;

  /**
   * Writes the latest result of the value and answers the row as stored. A definite negative
   * already on the row survives an `unavailable` answer (AC 31, `registerCheckAfter`), also
   * under two concurrent writers; an `active` answer clears it.
   */
  record(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
    write: RegisterCheckWrite,
  ): Promise<RegisterCheck>;

  /** Deletes the hash of every shown name of this seller (the register withdrew its data). */
  forgetShownNames(market: MarketContext, sellerId: Id<'Seller'>): Promise<void>;

  /**
   * Keeps one answer of the register for good, whether or not it replaced the latest one (tax
   * section PR 0.5): the time of each check, its outcome and what it said about the registration.
   */
  log(market: MarketContext, sellerId: Id<'Seller'>, entry: RegisterCheckLogEntry): Promise<void>;

  /** The latest entries of the log for this number, newest first. */
  latestLog(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
    limit: number,
  ): Promise<readonly RegisterCheckLogEntry[]>;
}

export interface RegisterCheckLogEntry {
  readonly index: IdentifierIndexKey;
  readonly outcome: RegisterOutcome;
  readonly tax: RegisterTaxAnswer;
  readonly checkedAt: Temporal.Instant;
  readonly checkedBy: RegisterChecker;
}

export const REGISTER_CHECK_REPOSITORY = Symbol('REGISTER_CHECK_REPOSITORY');
