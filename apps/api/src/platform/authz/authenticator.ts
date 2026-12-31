import type {
  AuthenticatedActor,
  CallContext,
  MarketContext,
  Result,
} from '@mondapac/shared-kernel';

/** Where a session token came from (identity design 6.2): a session is bound to one. */
export type SessionTransport = 'cookie' | 'bearer';

/**
 * A presented session credential (platform-foundations design 6.3, as changed by identity
 * design 5.1): the token and the transport it arrived on. The token is a secret: it is never
 * logged, stored, returned or put in an error.
 */
export interface SessionCredential {
  readonly token: string;
  readonly transport: SessionTransport;
}

/**
 * One answer for every cause (foundations 6.3 row 3): unknown, expired, revoked, another
 * Market, another transport, a disabled account. The guard answers `session.invalid`.
 */
export type CredentialRejected = { readonly code: 'credential.rejected' };

/** What the entry adapter knows of the request beyond its credential. */
export interface AuthenticateOptions {
  /**
   * The request is a panel's own poll from a hidden tab, not a person at work: it authenticates
   * as usual, but does not count as activity, so it never keeps an idle session alive.
   */
  readonly background?: boolean;
}

/** What an acting admin asked for, as the entry adapter knows it (ADR-0088). */
export interface ActingViewRequest {
  /** The route's pattern from our own source (`ordering/seller/orders/:orderId`), never the URL. */
  readonly route: string;
  /** The first UUID among the route's parameters: the record of the page; null for none. */
  readonly recordId: string | null;
}

/**
 * The port `identity` implements from slice 2 (foundations 6.3; identity design 5.1, 6.2).
 * The actor guard calls it once per request that presents a session credential for the route's
 * population, after the Market guard and the rate limiter.
 *
 * It reads committed state on every call, in a read-only unit of its own, and caches nothing
 * (ADR-0018 decisions 2 and 3). An infrastructure failure throws and yields no actor; the
 * guard then answers `access.unavailable` (fail closed). The return type excludes the system
 * actor.
 *
 * It takes a credential, never `undefined`: a request without one is the Market's anonymous
 * actor, which only the platform's entry adapters may build (foundations 3.7), so the guard
 * attaches it itself. That is the one change to the signature of foundations 6.3, whose
 * `undefined` case it implements.
 */
export interface Authenticator {
  authenticate(
    market: MarketContext,
    credential: SessionCredential,
    options?: AuthenticateOptions,
  ): Promise<Result<AuthenticatedActor, CredentialRejected>>;

  /**
   * Records that an admin inside a seller's panel ("Login as Seller", SEL-08) looks at a page, the
   * first time in that opening. The guard calls it for every read of an acting actor, before the
   * route runs. It throws when the row was not written; the guard then answers
   * `access.unavailable`.
   */
  recordActingView(context: CallContext, request: ActingViewRequest): Promise<void>;
}

/**
 * Nest token of the {@link Authenticator}. `IdentityModule` provides and exports it; the actor
 * guard, declared by `app.module.ts`, injects it. Required at start in both roles: an unbound
 * token fails boot (foundations 6.3 row 1), and `platform/` ships no fallback.
 */
export const AUTHENTICATOR = Symbol('AUTHENTICATOR');
