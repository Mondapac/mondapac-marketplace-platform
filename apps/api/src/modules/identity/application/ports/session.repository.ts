import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Session, SessionRevokedReason } from '../../domain/session';
import type { AgentAccessStateCode } from '../../domain/agent-access';
import type { SellerAccessStateCode } from '../../domain/seller-access';

/** What the `Authenticator` reads per request, in one call (identity design 6.2). */
export interface SessionForAuthentication {
  readonly session: Session;
  readonly accountStatus: 'active' | 'disabled';
  /**
   * For a seller session (slice 5), read in the same call: the seller of the account's active
   * membership (null when it has none), and the access state of the session's seller (null
   * when it has none). Both null for every other population.
   */
  readonly activeMembershipSellerId: Id<'Seller'> | null;
  readonly sellerAccessState: SellerAccessStateCode | null;
  /**
   * The access state of the session's account from `agent_access` (ADR-0045 decision 5), read in
   * the same call: null when the account has no such row (every account that is not an agent's).
   */
  readonly agentAccessState: AgentAccessStateCode | null;
}

/**
 * The sessions of `identity` (identity design 3.5, 6.2; data design 3.4). Every method runs in
 * the caller's open unit (read-only where it only reads) and takes the `MarketContext` only;
 * the Market and tenant of every row come from it. The token itself never reaches this port:
 * only its SHA-256.
 *
 * The three methods that revoke take the whole `CallContext`: in the same unit they also end the
 * "Login as Seller" openings that depend on what they end (SEL-08, ADR-0088), each with its audit
 * row, so no caller can forget it.
 */
export interface SessionRepository {
  /** Stores a new session with the hash of its token. */
  add(market: MarketContext, session: Session, tokenHash: Uint8Array): Promise<void>;

  /** The session with this token hash and the status of its account, or null. */
  findForAuthentication(
    market: MarketContext,
    tokenHash: Uint8Array,
  ): Promise<SessionForAuthentication | null>;

  /** The session with this id, or null. */
  findById(market: MarketContext, id: Id<'Session'>): Promise<Session | null>;

  /**
   * The account's sessions that are not revoked and not past their absolute expiry at `now`,
   * most recently used first, at most `limit` (profile package 4). The idle timeout is the
   * caller's to apply (`sessionIsLive`).
   */
  listUnrevokedOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly Session[]>;

  /**
   * Writes `lastSeenAt = now` when it is older than `lastSeenBefore` and the session is not
   * revoked; a no-op otherwise (at most once a minute, identity design 6.1).
   */
  touch(
    market: MarketContext,
    id: Id<'Session'>,
    now: Temporal.Instant,
    lastSeenBefore: Temporal.Instant,
  ): Promise<void>;

  /**
   * Revokes this account's session if it is not revoked yet (a set-based update that never
   * loses against `touch`). Answers whether a row changed.
   */
  revoke(
    context: CallContext,
    id: Id<'Session'>,
    accountId: Id<'Account'>,
    reason: SessionRevokedReason,
    now: Temporal.Instant,
  ): Promise<boolean>;

  /**
   * Revokes every session of the account that is not revoked yet, except `exceptId` when given
   * (identity design 3.5: a reset ends all of them; a change all but the current one, which is
   * rotated). One set-based update; answers how many rows changed. The caller holds the
   * account's credential lock (`AccountRepository.lockCredential`), so a session a racing
   * sign-in opened with the old password is either already committed, and revoked here, or
   * never opened. It also records `now` as the account's `sessionsInvalidatedAt`, whether or
   * not a session was live (a session already signed out is skipped by the update, so this is
   * the only trace a job it started can see; Hassan M-585-1). The count is the sessions ended.
   */
  revokeAllOf(
    context: CallContext,
    accountId: Id<'Account'>,
    reason: SessionRevokedReason,
    now: Temporal.Instant,
    exceptId: Id<'Session'> | null,
  ): Promise<number>;

  /**
   * When the account's sessions were last ended in bulk for a reason other than a sign-out
   * (`revokeAllOf`), or null if never. A job started by a session stops when this is not before
   * the session's creation.
   */
  sessionsInvalidatedAt(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<Temporal.Instant | null>;

  /**
   * Revokes every session of the seller's accounts that is not revoked yet (identity design 3.3,
   * 3.5: the seller rejected or suspended; AC 14, AC 18): one set-based update on the sessions'
   * seller copy. The caller holds the seller access row's lock (it updated the row in the same
   * unit), and a seller sign-in takes that lock before it reads the state (item H), so a session
   * a racing sign-in opened is either already committed, and revoked here, or never opened.
   * Answers how many rows changed.
   */
  revokeAllOfSeller(
    context: CallContext,
    sellerId: Id<'Seller'>,
    reason: SessionRevokedReason,
    now: Temporal.Instant,
  ): Promise<number>;

  /**
   * Gives the account's live session a new token (identity design 6.2: the current session at a
   * password change): replaces its stored hash in place, only while it is not revoked. Answers
   * whether it did; false when the session was revoked or is gone.
   */
  rotate(
    market: MarketContext,
    id: Id<'Session'>,
    accountId: Id<'Account'>,
    tokenHash: Uint8Array,
  ): Promise<boolean>;

  /** Deletes sessions whose absolute expiry is before `expiredBefore`; answers how many. */
  purgeExpired(market: MarketContext, expiredBefore: Temporal.Instant): Promise<number>;
}

/** Nest token of the {@link SessionRepository}. */
export const SESSION_REPOSITORY = Symbol('SESSION_REPOSITORY');
