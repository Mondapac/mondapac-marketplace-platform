import { parseMarketId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type {
  ActingSelector,
  ActingSessionForAuthentication,
  ActingSessionRepository,
  EndedActingSession,
} from '../../application/ports/acting-session.repository';
import {
  isSellerPanelReason,
  type ActingEndedReason,
  type ActingSession,
  type SellerPanelView,
} from '../../domain/acting-session';
import { SELLER_ACCESS_STATES } from '../../domain/events';
import type { SellerAccessStateCode } from '../../domain/seller-access';
import { restoreSession, SESSION_SELECTED } from './prisma-session.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const SELECTED = {
  id: true,
  marketId: true,
  adminAccountId: true,
  adminSessionId: true,
  sellerId: true,
  ownerAccountId: true,
  reason: true,
  handoverExpiresAt: true,
  createdAt: true,
  lastSeenAt: true,
  idleTimeoutSeconds: true,
  absoluteExpiresAt: true,
  endedAt: true,
} as const;

interface ActingRow {
  readonly id: string;
  readonly marketId: string;
  readonly adminAccountId: string;
  readonly adminSessionId: string;
  readonly sellerId: string;
  readonly ownerAccountId: string;
  readonly reason: string;
  readonly handoverExpiresAt: Date;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly idleTimeoutSeconds: number;
  readonly absoluteExpiresAt: Date;
  readonly endedAt: Date | null;
}

function restore(row: ActingRow): ActingSession {
  const marketId = parseMarketId(row.marketId);
  if (!marketId.ok || !isSellerPanelReason(row.reason)) {
    throw new Error('identity.acting_sessions: a stored session is malformed');
  }
  return Object.freeze({
    id: row.id as Id<'Session'>,
    marketId: marketId.value,
    adminAccountId: row.adminAccountId as Id<'Account'>,
    adminSessionId: row.adminSessionId as Id<'Session'>,
    sellerId: row.sellerId as Id<'Seller'>,
    ownerAccountId: row.ownerAccountId as Id<'Account'>,
    reason: row.reason,
    handoverExpiresAt: toInstant(row.handoverExpiresAt),
    createdAt: toInstant(row.createdAt),
    lastSeenAt: toInstant(row.lastSeenAt),
    idleTimeoutSeconds: row.idleTimeoutSeconds,
    absoluteExpiresAt: toInstant(row.absoluteExpiresAt),
    endedAt: row.endedAt === null ? null : toInstant(row.endedAt),
  });
}

/**
 * {@link ActingSessionRepository} on `identity.acting_sessions` (ADR-0088). Every statement goes
 * through `PrismaService.tx(market)` with `marketId` at the top level of `where`; the nested reads
 * follow composite foreign keys, so they stay in the Market.
 */
export class PrismaActingSessionRepository implements ActingSessionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    market: MarketContext,
    session: ActingSession,
    handoverHash: Uint8Array,
  ): Promise<void> {
    await this.prisma.tx(market).identityActingSession.create({
      data: {
        id: session.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        adminAccountId: session.adminAccountId,
        adminSessionId: session.adminSessionId,
        sellerId: session.sellerId,
        ownerAccountId: session.ownerAccountId,
        reason: session.reason,
        handoverHash: Uint8Array.from(handoverHash),
        handoverExpiresAt: toDate(session.handoverExpiresAt),
        createdAt: toDate(session.createdAt),
        lastSeenAt: toDate(session.lastSeenAt),
        idleTimeoutSeconds: session.idleTimeoutSeconds,
        absoluteExpiresAt: toDate(session.absoluteExpiresAt),
      },
      select: { id: true },
    });
  }

  findByHandover(market: MarketContext, handoverHash: Uint8Array) {
    return this.findWithPeople(market, { handoverHash: Uint8Array.from(handoverHash) });
  }

  findForAuthentication(market: MarketContext, tokenHash: Uint8Array) {
    return this.findWithPeople(market, { tokenHash: Uint8Array.from(tokenHash) });
  }

  private async findWithPeople(
    market: MarketContext,
    secret: { handoverHash: Uint8Array<ArrayBuffer> } | { tokenHash: Uint8Array<ArrayBuffer> },
  ): Promise<ActingSessionForAuthentication | null> {
    const row = await this.prisma.tx(market).identityActingSession.findFirst({
      where: { marketId: market.marketId, ...secret },
      select: {
        ...SELECTED,
        admin: { select: { status: true, population: true, sessionsInvalidatedAt: true } },
        adminSession: { select: SESSION_SELECTED },
        owner: {
          select: {
            status: true,
            population: true,
            sessionsInvalidatedAt: true,
            sellerMemberships: { where: { state: 'active' }, select: { sellerId: true }, take: 1 },
          },
        },
        sellerAccess: { select: { state: true } },
      },
    });
    if (row === null) return null;
    const { admin, owner } = row;
    const state = row.sellerAccess.state;
    if (!(SELLER_ACCESS_STATES as readonly string[]).includes(state)) {
      throw new Error('identity.acting_sessions: a stored seller access state is malformed');
    }
    return {
      session: restore(row),
      adminActive: admin.status === 'active' && admin.population === 'admin',
      adminSessionsInvalidatedAt:
        admin.sessionsInvalidatedAt === null ? null : toInstant(admin.sessionsInvalidatedAt),
      adminSession: restoreSession(row.adminSession),
      ownerActive:
        owner.status === 'active' &&
        owner.population === 'seller' &&
        owner.sellerMemberships[0]?.sellerId === row.sellerId,
      ownerSessionsInvalidatedAt:
        owner.sessionsInvalidatedAt === null ? null : toInstant(owner.sessionsInvalidatedAt),
      sellerAccessState: state as SellerAccessStateCode,
    };
  }

  async redeem(
    market: MarketContext,
    handoverHash: Uint8Array,
    tokenHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const at = toDate(now);
    const { count } = await this.prisma.tx(market).identityActingSession.updateMany({
      where: {
        marketId: market.marketId,
        handoverHash: Uint8Array.from(handoverHash),
        handoverExpiresAt: { gt: at },
        endedAt: null,
      },
      data: {
        handoverHash: null,
        tokenHash: Uint8Array.from(tokenHash),
        redeemedAt: at,
        lastSeenAt: at,
      },
    });
    return count === 1;
  }

  async findById(market: MarketContext, id: Id<'Session'>): Promise<ActingSession | null> {
    const row = await this.prisma.tx(market).identityActingSession.findFirst({
      where: { marketId: market.marketId, id },
      select: SELECTED,
    });
    return row === null ? null : restore(row);
  }

  async touch(
    market: MarketContext,
    id: Id<'Session'>,
    now: Temporal.Instant,
    lastSeenBefore: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).identityActingSession.updateMany({
      where: {
        marketId: market.marketId,
        id,
        endedAt: null,
        lastSeenAt: { lte: toDate(lastSeenBefore) },
      },
      data: { lastSeenAt: toDate(now) },
    });
  }

  countOpenedSince(
    market: MarketContext,
    adminAccountId: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<number> {
    return this.prisma.tx(market).identityActingSession.count({
      where: { marketId: market.marketId, adminAccountId, createdAt: { gt: toDate(since) } },
    });
  }

  async adminsWithOpen(market: MarketContext): Promise<readonly Id<'Account'>[]> {
    // The partial unique index allows one open row per admin.
    const rows = await this.prisma.tx(market).identityActingSession.findMany({
      where: { marketId: market.marketId, endedAt: null },
      select: { adminAccountId: true },
    });
    return rows.map((row) => row.adminAccountId as Id<'Account'>);
  }

  async end(
    market: MarketContext,
    selector: ActingSelector,
    reason: ActingEndedReason,
    now: Temporal.Instant,
  ): Promise<readonly EndedActingSession[]> {
    const at = toDate(now);
    let where;
    if ('expiredAt' in selector) {
      // Past its fixed end, or its link was never used in time.
      const past = toDate(selector.expiredAt);
      where = {
        OR: [
          { absoluteExpiresAt: { lte: past } },
          { tokenHash: null, handoverExpiresAt: { lte: past } },
        ],
      };
    } else {
      where = selector;
    }
    const open = await this.prisma.tx(market).identityActingSession.findMany({
      where: { marketId: market.marketId, endedAt: null, ...where },
      select: { id: true, adminAccountId: true, sellerId: true, ownerAccountId: true },
      // One order for every ender, so two of them never wait for each other.
      orderBy: { id: 'asc' },
    });
    const ended: EndedActingSession[] = [];
    for (const row of open) {
      // The guard on `endedAt` decides which of two concurrent enders writes the audit row.
      const { count } = await this.prisma.tx(market).identityActingSession.updateMany({
        where: { marketId: market.marketId, id: row.id, endedAt: null },
        data: { endedAt: at, endedReason: reason },
      });
      if (count === 1) {
        ended.push({
          id: row.id as Id<'Session'>,
          adminAccountId: row.adminAccountId as Id<'Account'>,
          sellerId: row.sellerId as Id<'Seller'>,
          ownerAccountId: row.ownerAccountId as Id<'Account'>,
        });
      }
    }
    return ended;
  }

  async markViewed(
    market: MarketContext,
    id: Id<'Session'>,
    view: SellerPanelView,
    targetId: string,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).identityActingSessionView.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          actingSessionId: id,
          view,
          targetId,
          viewedAt: toDate(now),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async purgeExpired(market: MarketContext, expiredBefore: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).identityActingSession.deleteMany({
      where: { marketId: market.marketId, absoluteExpiresAt: { lt: toDate(expiredBefore) } },
    });
    return count;
  }
}
