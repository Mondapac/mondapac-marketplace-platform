import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ActingEndedReason,
  ActingSession,
  SellerPanelView,
} from '../../domain/acting-session';
import type { SellerAccessStateCode } from '../../domain/seller-access';
import type { Session } from '../../domain/session';

/** What the `Authenticator` reads for an acting session, in one call. */
export interface ActingSessionForAuthentication {
  readonly session: ActingSession;
  readonly adminActive: boolean;
  readonly adminSessionsInvalidatedAt: Temporal.Instant | null;
  /** The admin session it was opened from. */
  readonly adminSession: Session;
  /** The owner's account is active and still an active member of this seller. */
  readonly ownerActive: boolean;
  readonly ownerSessionsInvalidatedAt: Temporal.Instant | null;
  readonly sellerAccessState: SellerAccessStateCode;
}

/** Which open sessions to end. Each field narrows; at least one is given. */
export type ActingSelector =
  | { readonly id: Id<'Session'> }
  | { readonly adminAccountId: Id<'Account'> }
  | { readonly adminSessionId: Id<'Session'> }
  | { readonly ownerAccountId: Id<'Account'> }
  | { readonly sellerId: Id<'Seller'> }
  | { readonly expiredAt: Temporal.Instant };

/** An ended session, as its audit row needs it. */
export type EndedActingSession = Pick<
  ActingSession,
  'id' | 'adminAccountId' | 'sellerId' | 'ownerAccountId'
>;

/**
 * The openings of a seller's panel by an admin (SEL-08, ADR-0088). Every method runs in the
 * caller's open unit; the Market comes from the `MarketContext`. Only hashes reach this port.
 */
export interface ActingSessionRepository {
  add(market: MarketContext, session: ActingSession, handoverHash: Uint8Array): Promise<void>;
  /** The opening whose unused hand-over token this is, or null. */
  findByHandover(
    market: MarketContext,
    handoverHash: Uint8Array,
  ): Promise<ActingSessionForAuthentication | null>;
  /**
   * Swaps the hand-over token for the session token, only while it is unused, not expired and the
   * opening has not ended. One conditional update, so two tabs cannot both win.
   */
  redeem(
    market: MarketContext,
    handoverHash: Uint8Array,
    tokenHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean>;
  findForAuthentication(
    market: MarketContext,
    tokenHash: Uint8Array,
  ): Promise<ActingSessionForAuthentication | null>;
  findById(market: MarketContext, id: Id<'Session'>): Promise<ActingSession | null>;
  /** As `SessionRepository.touch`. */
  touch(
    market: MarketContext,
    id: Id<'Session'>,
    now: Temporal.Instant,
    lastSeenBefore: Temporal.Instant,
  ): Promise<void>;
  /** How many openings this admin made since `since`. */
  countOpenedSince(
    market: MarketContext,
    adminAccountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<number>;
  /** The admins with an opening that has not ended. */
  adminsWithOpen(market: MarketContext): Promise<readonly Id<'Account'>[]>;
  /** Ends every open one the selector names; answers exactly the ones this call ended. */
  end(
    market: MarketContext,
    selector: ActingSelector,
    reason: ActingEndedReason,
    now: Temporal.Instant,
  ): Promise<readonly EndedActingSession[]>;
  /** Marks a page as seen in this opening; true only the first time. */
  markViewed(
    market: MarketContext,
    id: Id<'Session'>,
    view: SellerPanelView,
    targetId: string,
    now: Temporal.Instant,
  ): Promise<boolean>;
  /** Deletes the ones whose absolute expiry is before `expiredBefore`. */
  purgeExpired(market: MarketContext, expiredBefore: Temporal.Instant): Promise<number>;
}

/** Nest token of the {@link ActingSessionRepository}. */
export const ACTING_SESSION_REPOSITORY = Symbol('ACTING_SESSION_REPOSITORY');
/** Nest token of the hand-over tokens: `SessionTokens` with a prefix of their own. */
export const HANDOVER_TOKENS = Symbol('HANDOVER_TOKENS');
