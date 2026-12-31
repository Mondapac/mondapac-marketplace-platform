import { Logger } from '@nestjs/common';
import { err, isActingAsSeller, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type {
  AuthenticatedActor,
  CallContext,
  Clock,
  MarketContext,
  Result,
} from '@mondapac/shared-kernel';
import { authenticatedActor } from '@mondapac/shared-kernel/authenticated-actor';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  ActingViewRequest,
  AuthenticateOptions,
  Authenticator,
  CredentialRejected,
  JobIdentity,
  JobIdentityResolver,
  SellerJobIdentity,
  SessionCredential,
} from '../../../../platform/authz';
import {
  lastSeenIsDue,
  LAST_SEEN_INTERVAL_SECONDS,
  sessionIsLive,
  type Session,
  type SessionRevokedReason,
} from '../../domain/session';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { actingSessionIsLive } from '../../domain/acting-session';
import { SellerPanelViewedAudit } from '../../domain/audit';
import { actingSessionHolds } from '../acting/acting-session-holds';
import { sellerPanelViewOf } from '../acting/seller-panel-views';
import type { EffectiveKeyResolver } from './effective-keys';
import type { ActingSessionRepository } from '../ports/acting-session.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { AccountRepository } from '../ports/account.repository';
import type { SellerMembershipRepository } from '../ports/seller-team.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SessionTokens } from '../ports/session-secrets';

const REJECTED: CredentialRejected = Object.freeze({ code: 'credential.rejected' });

export interface SessionAuthenticatorDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sessions: SessionRepository;
  readonly tokens: SessionTokens;
  readonly clock: Clock;
  /** SEL-08 (ADR-0088): what an acting session is checked against on every request. */
  readonly acting: ActingSessionRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly audit: AuditWriter;
}

/**
 * identity's {@link Authenticator} (identity design 4 rule 1, 6.2; platform-foundations 6.3):
 * the one file that builds authenticated actors, through the kernel's `authenticatedActor`
 * (dependency-cruiser `authenticated-actor-is-built-by-the-authenticator`).
 *
 * Per request, in a read-only unit of its own (P 3.1 row 9; ADR-0025), one call reads the
 * session by the SHA-256 of the token, the status of its account and, for a seller session, the
 * account's active membership and the state of the session's seller. The session must be of
 * the request's Market and the presented transport, not revoked, inside both lifetimes (6.1),
 * and its account active; a seller session's membership must be of its seller, and that seller
 * not suspended (slice 5); an agent session's account must have its agent access `active`
 * (ADR-0045 decision 5). The actor carries the session's seller. Every
 * cause is the same `credential.rejected`; nothing is cached; the token is never logged.
 *
 * A token that is no session's may be an acting session's ("Login as Seller", SEL-08, ADR-0088):
 * then the opening must be live and everything it stands on must still hold
 * ({@link actingSessionHolds}), and the actor is of the seller population and that seller, with the
 * real admin's account and `actingAs` set.
 *
 * The once-a-minute `lastSeenAt` write runs afterwards in its own short read-write unit; a
 * failure there is logged and does not refuse the request (the read already decided). A background
 * poll of a hidden panel tab skips it: the poll is not the person's activity, so an admin who has
 * left the desk is still signed out after the idle timeout.
 */
export class SessionAuthenticator implements Authenticator {
  readonly #logger = new Logger('SessionAuthenticator');

  constructor(private readonly deps: SessionAuthenticatorDependencies) {}

  async authenticate(
    market: MarketContext,
    credential: SessionCredential,
    options: AuthenticateOptions = {},
  ): Promise<Result<AuthenticatedActor, CredentialRejected>> {
    const tokenHash = this.deps.tokens.hashOf(credential.token);
    if (tokenHash === null) return err(REJECTED);
    const now = this.deps.clock.now();
    const found = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.sessions.findForAuthentication(market, tokenHash)),
      { readOnly: true },
    );
    if (!found.ok) return err(REJECTED);
    if (found.value === null)
      return this.authenticateActing(market, credential, options, tokenHash);
    const {
      session,
      accountStatus,
      activeMembershipSellerId,
      sellerAccessState,
      agentAccessState,
    } = found.value;
    // 6.2, slice 5: a seller session needs the account's active membership of the session's
    // seller, and that seller not suspended; any other session carries no seller.
    const sellerHolds =
      session.population === 'seller'
        ? session.sellerId !== null &&
          activeMembershipSellerId === session.sellerId &&
          sellerAccessState !== null &&
          sellerAccessState !== 'suspended'
        : session.sellerId === null;
    // ADR-0045 decision 5: an agent session needs the account's agent access row in `active`
    // (suspending revokes the sessions too; this read refuses one that outlived it). Any other
    // session's account has no such row.
    const agentHolds =
      session.population === 'agent' ? agentAccessState === 'active' : agentAccessState === null;
    if (
      session.marketId !== market.marketId ||
      session.transport !== credential.transport ||
      accountStatus !== 'active' ||
      !sellerHolds ||
      !agentHolds ||
      !sessionIsLive(session, now)
    ) {
      return err(REJECTED);
    }
    const actor = authenticatedActor(market, {
      population: session.population,
      accountId: session.accountId,
      sessionId: session.id,
      sellerId: session.sellerId,
    });
    await this.touch(market, this.deps.sessions, session, options, now);
    return ok(actor);
  }

  private async authenticateActing(
    market: MarketContext,
    credential: SessionCredential,
    options: AuthenticateOptions,
    tokenHash: Uint8Array,
  ): Promise<Result<AuthenticatedActor, CredentialRejected>> {
    if (credential.transport !== 'cookie') return err(REJECTED);
    const now = this.deps.clock.now();
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const found = await this.deps.acting.findForAuthentication(market, tokenHash);
        const holds =
          found !== null &&
          actingSessionIsLive(found.session, now) &&
          (await actingSessionHolds(this.deps, market, found, now));
        return ok(holds ? found.session : null);
      },
      { readOnly: true },
    );
    if (!read.ok || read.value === null) return err(REJECTED);
    const session = read.value;
    const { adminAccountId, sellerId, ownerAccountId } = session;
    const actor = authenticatedActor(market, {
      population: 'seller',
      accountId: adminAccountId,
      sessionId: session.id,
      sellerId,
      actingAs: { adminAccountId, sellerId, ownerAccountId },
    });
    await this.touch(market, this.deps.acting, session, options, now);
    return ok(actor);
  }

  /**
   * ADR-0088: the first time an acting admin asks for a page of the seller's panel, one
   * `identity.seller-panel.viewed` row, in its own unit and before anything is answered. A failure
   * throws, and the guard refuses the request.
   */
  async recordActingView(context: CallContext, request: ActingViewRequest): Promise<void> {
    const { actor, market } = context;
    if (!isActingAsSeller(actor)) return;
    const view = sellerPanelViewOf(request.route);
    if (view === null) return;
    const record = request.recordId === null ? null : parseId(request.recordId);
    const recordId = record?.ok === true ? record.value : null;
    const { sellerId } = actor.actingAs;
    const written = await this.deps.unitOfWork.run(market, async () => {
      const first = await this.deps.acting.markViewed(
        market,
        actor.sessionId,
        view,
        recordId ?? sellerId,
        this.deps.clock.now(),
      );
      if (first) {
        await this.deps.audit.record(
          context,
          SellerPanelViewedAudit.entry(sellerId, {
            after: { actingSessionId: actor.sessionId, view, pageRecordId: recordId },
          }),
        );
      }
      return ok(undefined);
    });
    if (!written.ok) throw new Error('identity: the view of an acting session was not recorded');
  }

  private async touch(
    market: MarketContext,
    sessions: Pick<SessionRepository, 'touch'>,
    session: Pick<Session, 'id' | 'lastSeenAt'>,
    options: AuthenticateOptions,
    now: Temporal.Instant,
  ): Promise<void> {
    if (options.background === true || !lastSeenIsDue(session, now)) return;
    try {
      await this.deps.unitOfWork.run(market, async () => {
        await sessions.touch(
          market,
          session.id,
          now,
          now.subtract({ seconds: LAST_SEEN_INTERVAL_SECONDS }),
        );
        return ok(undefined);
      });
    } catch {
      this.#logger.warn({
        msg: 'identity.session.last-seen-not-written',
        marketId: market.marketId,
        sessionId: session.id,
      });
    }
  }
}

export interface AdminJobIdentityDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  /** Needed by {@link AdminJobIdentityResolver.resumeLiveAdmin} only. */
  readonly clock?: Clock;
}

/**
 * The only revocation that leaves what a person started in the session running: the person signed
 * out (their import goes on). Natural expiry or idleness is no revocation at all (`revokedAt` is
 * null). **Every other reason ends the job**, including one added later: a list of the reasons that
 * stop it would fail open (a hijacked session that the real owner ends by changing the password,
 * signing out elsewhere or resetting the second factor must not keep working). Hassan M-585-1.
 */
export const SESSION_REASONS_THAT_LEAVE_JOBS: ReadonlySet<string> = new Set<SessionRevokedReason>([
  'sign-out',
]);

/**
 * identity's {@link JobIdentityResolver}: the second thing this file builds actors for, next to the
 * {@link SessionAuthenticator} (dependency-cruiser `authenticated-actor-is-built-by-the-authenticator`).
 * A background job that the admin started runs as that admin, later (catalog design 14a). In one
 * read-only unit it reads the kept session and the account: the session must be the account's, of
 * the Market and of the admin population, and the account must be active. The session may have
 * ended by the person signing out, or by its lifetime running out (neither cancels an import the
 * person started); a session that was revoked for any other reason does, and so does a bulk end of
 * the account's sessions after the session began, even when the session had signed out first and
 * the bulk update skipped it (`sessionsInvalidatedAt`; Hassan M-585-1). Nothing is cached, and the
 * actor holds no permission: the gate asks `identity` again for every use case the job calls.
 */
export class AdminJobIdentityResolver implements Pick<
  JobIdentityResolver,
  'resumeAdmin' | 'resumeLiveAdmin'
> {
  constructor(private readonly deps: AdminJobIdentityDependencies) {}

  /**
   * The staff-preview resume (ADR-0057 decision 10): the same reads, and the session must be live
   * now ({@link sessionIsLive}: not revoked for any reason, inside both lifetimes) and not followed
   * by a bulk end of the account's sessions. With no clock it answers null (fail closed).
   */
  async resumeLiveAdmin(market: MarketContext, identity: JobIdentity) {
    const clock = this.deps.clock;
    if (clock === undefined) return null;
    const found = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          session: await this.deps.sessions.findById(market, identity.sessionId),
          account: await this.deps.accounts.findById(market, identity.accountId),
          invalidatedAt: await this.deps.sessions.sessionsInvalidatedAt(market, identity.accountId),
        }),
      { readOnly: true },
    );
    if (!found.ok) return null;
    const { session, account, invalidatedAt } = found.value;
    if (
      session === null ||
      account === null ||
      session.marketId !== market.marketId ||
      session.accountId !== identity.accountId ||
      session.population !== 'admin' ||
      session.sellerId !== null ||
      !sessionIsLive(session, clock.now()) ||
      (invalidatedAt !== null && Temporal.Instant.compare(invalidatedAt, session.createdAt) >= 0) ||
      account.state.population !== 'admin' ||
      account.state.status !== 'active'
    ) {
      return null;
    }
    return authenticatedActor(market, {
      population: 'admin',
      accountId: identity.accountId,
      sessionId: identity.sessionId,
      sellerId: null,
    });
  }

  async resumeAdmin(market: MarketContext, identity: JobIdentity) {
    const found = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          session: await this.deps.sessions.findById(market, identity.sessionId),
          account: await this.deps.accounts.findById(market, identity.accountId),
          invalidatedAt: await this.deps.sessions.sessionsInvalidatedAt(market, identity.accountId),
        }),
      { readOnly: true },
    );
    if (!found.ok) return null;
    const { session, account, invalidatedAt } = found.value;
    if (
      session === null ||
      account === null ||
      session.marketId !== market.marketId ||
      session.accountId !== identity.accountId ||
      session.population !== 'admin' ||
      session.sellerId !== null ||
      (session.revokedAt !== null &&
        (session.revokedReason === null ||
          !SESSION_REASONS_THAT_LEAVE_JOBS.has(session.revokedReason))) ||
      // A bulk end of the account's sessions after this one began (a reset, a change, a second
      // factor change, "sign out elsewhere"), even though this session had signed out first and
      // was skipped by it (Hassan M-585-1).
      (invalidatedAt !== null && Temporal.Instant.compare(invalidatedAt, session.createdAt) >= 0) ||
      account.state.population !== 'admin' ||
      account.state.status !== 'active'
    ) {
      return null;
    }
    return authenticatedActor(market, {
      population: 'admin',
      accountId: identity.accountId,
      sessionId: identity.sessionId,
      sellerId: null,
    });
  }
}

export interface SellerJobIdentityDependencies extends AdminJobIdentityDependencies {
  readonly memberships: SellerMembershipRepository;
}

/**
 * The seller counterpart of {@link AdminJobIdentityResolver} (catalog design 14c): a background job a
 * seller's account started (the seller import) runs as that account, later. In one read-only unit it
 * reads the kept session, the account and the account's active membership. The session must be the
 * account's, of the Market, of the `seller` population and of **this** seller, with no acting-as
 * marker (Login as Seller must not start or feed a job: an acting-as session is never resumed); it
 * may have ended by a sign-out or by running out, and by nothing else (the same
 * {@link SESSION_REASONS_THAT_LEAVE_JOBS}, and the same bulk-end rule, as the admin's). The account
 * must be active and still an active member of that seller. The seller's access state is **not**
 * read: a suspension is the gate's and the per-row eligibility check's outcome, so it is not
 * confused with a lost identity. Nothing is cached and the actor holds no permission.
 */
export class SellerJobIdentityResolver implements Pick<JobIdentityResolver, 'resumeSeller'> {
  constructor(private readonly deps: SellerJobIdentityDependencies) {}

  async resumeSeller(market: MarketContext, identity: SellerJobIdentity) {
    const found = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          session: await this.deps.sessions.findById(market, identity.sessionId),
          account: await this.deps.accounts.findById(market, identity.accountId),
          membership: await this.deps.memberships.findActiveByAccount(market, identity.accountId),
          invalidatedAt: await this.deps.sessions.sessionsInvalidatedAt(market, identity.accountId),
        }),
      { readOnly: true },
    );
    if (!found.ok) return null;
    const { session, account, membership, invalidatedAt } = found.value;
    if (
      session === null ||
      account === null ||
      membership === null ||
      session.marketId !== market.marketId ||
      session.accountId !== identity.accountId ||
      session.population !== 'seller' ||
      session.sellerId !== identity.sellerId ||
      // The reserved acting-as marker (identity design 3.4 row 6): no session carries it yet; one
      // that does is never resumed.
      hasActingAsMarker(session) ||
      (session.revokedAt !== null &&
        (session.revokedReason === null ||
          !SESSION_REASONS_THAT_LEAVE_JOBS.has(session.revokedReason))) ||
      (invalidatedAt !== null && Temporal.Instant.compare(invalidatedAt, session.createdAt) >= 0) ||
      account.state.population !== 'seller' ||
      account.state.status !== 'active' ||
      membership.state.state !== 'active' ||
      membership.state.sellerId !== identity.sellerId
    ) {
      return null;
    }
    return authenticatedActor(market, {
      population: 'seller',
      accountId: identity.accountId,
      sessionId: identity.sessionId,
      sellerId: identity.sellerId,
    });
  }
}

/** Whether a session carries the reserved acting-as marker (identity design 3.4 row 6). */
export function hasActingAsMarker(session: object): boolean {
  if (!Object.hasOwn(session, 'actingAs')) return false;
  const marker = (session as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

/** Both resumes behind the one port the platform names (`JOB_IDENTITY_RESOLVER`). */
export function jobIdentityResolverOf(
  admin: Pick<JobIdentityResolver, 'resumeAdmin' | 'resumeLiveAdmin'>,
  seller: Pick<JobIdentityResolver, 'resumeSeller'>,
): JobIdentityResolver {
  return {
    resumeAdmin: (market, identity) => admin.resumeAdmin(market, identity),
    resumeLiveAdmin: (market, identity) => admin.resumeLiveAdmin(market, identity),
    resumeSeller: (market, identity) => seller.resumeSeller(market, identity),
  };
}
