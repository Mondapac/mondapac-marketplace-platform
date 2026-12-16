import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { JoinCodeRecord } from '../../domain/join-code';

/**
 * The join codes of `agents` (data design 2.1). Every method runs in the caller's open unit and
 * scopes by the Market. Codes and emails are passed only as HMACs; nothing here logs them.
 */
export interface JoinCodeRepository {
  findById(market: MarketContext, codeId: Id<'JoinCode'>): Promise<JoinCodeRecord | null>;

  /** The rows not yet closed whose email HMAC is one of these (one per key version). */
  openForEmail(
    market: MarketContext,
    emailHmacs: readonly Uint8Array[],
  ): Promise<readonly JoinCodeRecord[]>;

  /**
   * Stores a new code. Another open code of the same email (the partial unique key) throws
   * {@link JoinCodeOpenError}, which aborts the unit.
   */
  add(market: MarketContext, code: JoinCodeRecord): Promise<void>;

  /** Closes an open row at `at`; false when it was closed already. */
  close(market: MarketContext, codeId: Id<'JoinCode'>, at: Temporal.Instant): Promise<boolean>;

  /** The open (not closed) row reserved for this account, or null (the redeem). */
  findOpenReservedFor(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<JoinCodeRecord | null>;

  /**
   * Locks the row of this agent invitation `FOR UPDATE` until the unit ends and reads it; null
   * when there is none (part 3b: the join finds its row by the invitation of the link).
   */
  lockForInvitation(
    market: MarketContext,
    invitationId: Id<'Invitation'>,
  ): Promise<JoinCodeRecord | null>;

  /**
   * Counts one wrong code on a locked open row read with `seen` attempts: one UPDATE sets the
   * count to `seen + 1` and, at the limit, closes the row in the same statement (Mojtaba, PR
   * #1887). Answers the new count, or null when the row changed meanwhile (closed, or another
   * count).
   */
  countWrongCode(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    seen: number,
    at: Temporal.Instant,
  ): Promise<number | null>;

  /**
   * Reserves an open row for one account until `until`; false when it was closed meanwhile or
   * another reservation is still live at `now` (the statement's own backstop to the lock).
   */
  reserve(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
    until: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Clears the reservation of this account on a row not yet redeemed (the join failed before the
   * account existed); false when the row is closed, or holds another reservation or none.
   */
  clearReservation(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
  ): Promise<boolean>;

  /**
   * Redeems and closes an open row reserved for `accountId` at `at` (the reservation stays as the
   * record of who held it); false when it was closed meanwhile or reserved for another account.
   */
  redeem(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Revokes and closes an open row at `at`; false when it was closed already. */
  revoke(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean>;
}

/** Nest token of the {@link JoinCodeRepository}. */
export const JOIN_CODE_REPOSITORY = Symbol('JOIN_CODE_REPOSITORY');

/** An open code of the same email exists (`join_codes_market_id_email_hmac_open_key`). */
export class JoinCodeOpenError extends Error {
  override readonly name = 'JoinCodeOpenError';
  constructor() {
    super('agents: an open join code for this email exists');
  }
}
