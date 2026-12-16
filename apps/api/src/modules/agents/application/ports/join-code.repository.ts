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
