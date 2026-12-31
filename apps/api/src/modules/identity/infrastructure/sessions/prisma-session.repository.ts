import { parseMarketId, POPULATIONS, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Population } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  endActingSessions,
  type EndActingSessionsDependencies,
} from '../../application/acting/end-acting-sessions';
import type { ActingSelector } from '../../application/ports/acting-session.repository';
import type { ActingEndedReason } from '../../domain/acting-session';
import type {
  SessionForAuthentication,
  SessionRepository,
} from '../../application/ports/session.repository';
import { parseDeviceCode } from '../../domain/device';
import { SELLER_ACCESS_STATES } from '../../domain/events';
import type { SellerAccessStateCode } from '../../domain/seller-access';
import type { Session, SessionRevokedReason } from '../../domain/session';
import { isAgentAccessState } from '../../domain/agent-access';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

export const SESSION_SELECTED = {
  id: true,
  marketId: true,
  accountId: true,
  population: true,
  sellerId: true,
  transport: true,
  device: true,
  createdAt: true,
  lastSeenAt: true,
  idleTimeoutSeconds: true,
  absoluteExpiresAt: true,
  revokedAt: true,
  revokedReason: true,
} as const;

interface SessionRow {
  readonly id: string;
  readonly marketId: string;
  readonly accountId: string;
  readonly population: string;
  readonly sellerId: string | null;
  readonly transport: string;
  readonly device: string | null;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly idleTimeoutSeconds: number;
  readonly absoluteExpiresAt: Date;
  readonly revokedAt: Date | null;
  readonly revokedReason: string | null;
}

export function restoreSession(row: SessionRow): Session {
  const marketId = parseMarketId(row.marketId);
  if (
    !marketId.ok ||
    !(POPULATIONS as readonly string[]).includes(row.population) ||
    (row.transport !== 'cookie' && row.transport !== 'bearer')
  ) {
    throw new Error('identity.sessions: a stored session is malformed');
  }
  return Object.freeze({
    id: row.id as Id<'Session'>,
    marketId: marketId.value,
    accountId: row.accountId as Id<'Account'>,
    population: row.population as Population,
    sellerId: row.sellerId as Id<'Seller'> | null,
    transport: row.transport,
    device: parseDeviceCode(row.device),
    createdAt: toInstant(row.createdAt),
    lastSeenAt: toInstant(row.lastSeenAt),
    idleTimeoutSeconds: row.idleTimeoutSeconds,
    absoluteExpiresAt: toInstant(row.absoluteExpiresAt),
    revokedAt: row.revokedAt === null ? null : toInstant(row.revokedAt),
    revokedReason: row.revokedReason,
  });
}

/**
 * {@link SessionRepository} on `identity.sessions` (data design 3.4). Every statement goes
 * through `PrismaService.tx(market)` with `marketId` at the top level of `where`. The per-request
 * read is one call by the unique `(market_id, token_hash)`, with the account's status through
 * the relation (a nested read; nested writes are refused by the guard).
 */
export class PrismaSessionRepository implements SessionRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actingSessions: EndActingSessionsDependencies,
  ) {}

  async add(market: MarketContext, session: Session, tokenHash: Uint8Array): Promise<void> {
    await this.prisma.tx(market).identitySession.create({
      data: {
        id: session.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: session.accountId,
        population: session.population,
        sellerId: session.sellerId,
        tokenHash: Uint8Array.from(tokenHash),
        transport: session.transport,
        device: session.device,
        createdAt: toDate(session.createdAt),
        lastSeenAt: toDate(session.lastSeenAt),
        idleTimeoutSeconds: session.idleTimeoutSeconds,
        absoluteExpiresAt: toDate(session.absoluteExpiresAt),
        revokedAt: session.revokedAt === null ? null : toDate(session.revokedAt),
        revokedReason: session.revokedReason,
      },
      select: { id: true },
    });
  }

  async findForAuthentication(
    market: MarketContext,
    tokenHash: Uint8Array,
  ): Promise<SessionForAuthentication | null> {
    // One call (6.2): the session, its account's status, the account's active membership (at
    // most one: the partial unique key), the account's agent access state (ADR-0045) and the
    // state of the session's seller. The nested
    // reads follow composite foreign keys, so they stay in the session's Market (C3).
    const row = await this.prisma.tx(market).identitySession.findFirst({
      where: { marketId: market.marketId, tokenHash: Uint8Array.from(tokenHash) },
      select: {
        ...SESSION_SELECTED,
        account: {
          select: {
            status: true,
            sellerMemberships: { where: { state: 'active' }, select: { sellerId: true }, take: 1 },
            agentAccess: { select: { state: true } },
          },
        },
        sellerAccess: { select: { state: true } },
      },
    });
    if (row === null) return null;
    const status = row.account.status;
    if (status !== 'active' && status !== 'disabled') {
      throw new Error('identity.accounts: a stored account status is malformed');
    }
    const sellerState = row.sellerAccess?.state ?? null;
    if (
      sellerState !== null &&
      !(SELLER_ACCESS_STATES as readonly string[]).includes(sellerState)
    ) {
      throw new Error('identity.seller_access: a stored state is malformed');
    }
    const agentState = row.account.agentAccess?.state ?? null;
    if (agentState !== null && !isAgentAccessState(agentState)) {
      throw new Error('identity.agent_access: a stored state is malformed');
    }
    return {
      session: restoreSession(row),
      accountStatus: status,
      agentAccessState: agentState,
      activeMembershipSellerId:
        (row.account.sellerMemberships[0]?.sellerId as Id<'Seller'> | undefined) ?? null,
      sellerAccessState: sellerState as SellerAccessStateCode | null,
    };
  }

  async findById(market: MarketContext, id: Id<'Session'>): Promise<Session | null> {
    const row = await this.prisma.tx(market).identitySession.findFirst({
      where: { marketId: market.marketId, id },
      select: SESSION_SELECTED,
    });
    return row === null ? null : restoreSession(row);
  }

  async listUnrevokedOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly Session[]> {
    // On the index (market_id, account_id) (data design 3.4); the idle timeout is decided by
    // the caller from the Clock, like every other expiry.
    const rows = await this.prisma.tx(market).identitySession.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        revokedAt: null,
        absoluteExpiresAt: { gt: toDate(now) },
      },
      select: SESSION_SELECTED,
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(restoreSession);
  }

  async touch(
    market: MarketContext,
    id: Id<'Session'>,
    now: Temporal.Instant,
    lastSeenBefore: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).identitySession.updateMany({
      where: {
        marketId: market.marketId,
        id,
        revokedAt: null,
        lastSeenAt: { lte: toDate(lastSeenBefore) },
      },
      data: { lastSeenAt: toDate(now) },
    });
  }

  async revoke(
    context: CallContext,
    id: Id<'Session'>,
    accountId: Id<'Account'>,
    reason: SessionRevokedReason,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { market } = context;
    const { count } = await this.prisma.tx(market).identitySession.updateMany({
      where: { marketId: market.marketId, id, accountId, revokedAt: null },
      data: { revokedAt: toDate(now), revokedReason: reason },
    });
    await this.endActing(context, { adminSessionId: id }, 'admin-session-ended', now);
    return count === 1;
  }

  async revokeAllOf(
    context: CallContext,
    accountId: Id<'Account'>,
    reason: SessionRevokedReason,
    now: Temporal.Instant,
    exceptId: Id<'Session'> | null,
  ): Promise<number> {
    const { market } = context;
    // On the index (market_id, account_id) (data design 3.4).
    const { count } = await this.prisma.tx(market).identitySession.updateMany({
      where: {
        marketId: market.marketId,
        accountId,
        revokedAt: null,
        ...(exceptId === null ? {} : { id: { not: exceptId } }),
      },
      data: { revokedAt: toDate(now), revokedReason: reason },
    });
    // Whether or not a session was live: the update above skips a session that is already
    // revoked (a sign-out), and a job that session started must still learn of this (M-585-1).
    // The stamp keeps the greater of the stored and the new instant, so it never goes backwards
    // when an API instance with a slower clock revokes later (Hassan I-585-7). The `where` makes
    // that one atomic statement without raw SQL: a stamp that is already later or equal stays.
    const instant = toDate(now);
    await this.prisma.tx(market).identityAccount.updateMany({
      where: {
        marketId: market.marketId,
        id: accountId,
        OR: [{ sessionsInvalidatedAt: null }, { sessionsInvalidatedAt: { lt: instant } }],
      },
      data: { sessionsInvalidatedAt: instant },
    });
    // Whatever `exceptId` keeps: an opening is never the session the caller goes on with.
    await this.endActing(context, { adminAccountId: accountId }, 'admin-session-ended', now);
    await this.endActing(context, { ownerAccountId: accountId }, 'owner-sessions-ended', now);
    return count;
  }

  async sessionsInvalidatedAt(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<Temporal.Instant | null> {
    const row = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, id: accountId },
      select: { sessionsInvalidatedAt: true },
    });
    return row?.sessionsInvalidatedAt == null ? null : toInstant(row.sessionsInvalidatedAt);
  }

  async revokeAllOfSeller(
    context: CallContext,
    sellerId: Id<'Seller'>,
    reason: SessionRevokedReason,
    now: Temporal.Instant,
  ): Promise<number> {
    const { market } = context;
    // On the partial index sessions_market_id_seller_id_seller_idx (data design 8.4); the
    // predicate `seller_id IS NOT NULL` is implied by the equality.
    const { count } = await this.prisma.tx(market).identitySession.updateMany({
      where: { marketId: market.marketId, sellerId, revokedAt: null },
      data: { revokedAt: toDate(now), revokedReason: reason },
    });
    await this.endActing(context, { sellerId }, 'seller-access-changed', now);
    return count;
  }

  /** SEL-08 (ADR-0088): the openings of a seller's panel that end with these sessions. */
  private endActing(
    context: CallContext,
    selector: ActingSelector,
    reason: ActingEndedReason,
    now: Temporal.Instant,
  ): Promise<number> {
    return endActingSessions(this.actingSessions, context, selector, reason, now);
  }

  async rotate(
    market: MarketContext,
    id: Id<'Session'>,
    accountId: Id<'Account'>,
    tokenHash: Uint8Array,
  ): Promise<boolean> {
    // By primary key; not a HOT update, because the token hash is indexed (data design 3.4).
    const { count } = await this.prisma.tx(market).identitySession.updateMany({
      where: { marketId: market.marketId, id, accountId, revokedAt: null },
      data: { tokenHash: Uint8Array.from(tokenHash) },
    });
    return count === 1;
  }

  async purgeExpired(market: MarketContext, expiredBefore: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).identitySession.deleteMany({
      where: { marketId: market.marketId, absoluteExpiresAt: { lt: toDate(expiredBefore) } },
    });
    return count;
  }
}
