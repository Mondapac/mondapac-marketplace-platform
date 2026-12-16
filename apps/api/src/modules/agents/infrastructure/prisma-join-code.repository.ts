import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  JoinCodeOpenError,
  type JoinCodeRepository,
} from '../application/ports/join-code.repository';
import { JOIN_CODE_MAX_ATTEMPTS, type JoinCodeRecord } from '../domain/join-code';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

/** The partial unique key of one open code per email (data design 2.1). */
const OPEN_EMAIL_KEY = 'join_codes_market_id_email_hmac_open_key';

interface JoinCodeRow {
  readonly codeId: string;
  readonly invitationId: string;
  readonly codeHmac: Uint8Array;
  readonly emailHmac: Uint8Array;
  readonly hmacKeyId: string;
  readonly startingRateBps: number | null;
  readonly issuedBy: string;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly failedAttempts: number;
  readonly reservedUntil: Date | null;
  readonly reservedAccountId: string | null;
  readonly redeemedAt: Date | null;
  readonly redeemedAccountId: string | null;
  readonly closedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedBy: string | null;
}

const recordOf = (row: JoinCodeRow): JoinCodeRecord => ({
  codeId: row.codeId as Id<'JoinCode'>,
  invitationId: row.invitationId as Id<'Invitation'>,
  codeHmac: Uint8Array.from(row.codeHmac),
  emailHmac: Uint8Array.from(row.emailHmac),
  hmacKeyId: row.hmacKeyId,
  startingRateBps: row.startingRateBps,
  issuedBy: row.issuedBy as Id<'Account'>,
  issuedAt: toInstant(row.issuedAt),
  expiresAt: toInstant(row.expiresAt),
  failedAttempts: row.failedAttempts,
  reservedUntil: maybeInstant(row.reservedUntil),
  reservedAccountId: row.reservedAccountId as Id<'Account'> | null,
  redeemedAt: maybeInstant(row.redeemedAt),
  redeemedAccountId: row.redeemedAccountId as Id<'Account'> | null,
  closedAt: maybeInstant(row.closedAt),
  revokedAt: maybeInstant(row.revokedAt),
  revokedBy: row.revokedBy as Id<'Account'> | null,
});

/**
 * {@link JoinCodeRepository} on `agents.join_codes`, scoped by `marketId` in every `where`. A
 * closing change names `closedAt: null`, so a row closed meanwhile is left alone (the trigger
 * would refuse it anyway).
 */
export class PrismaJoinCodeRepository implements JoinCodeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(market: MarketContext, codeId: Id<'JoinCode'>): Promise<JoinCodeRecord | null> {
    const row = await this.prisma.tx(market).agentsJoinCode.findFirst({
      where: { marketId: market.marketId, codeId },
    });
    return row === null ? null : recordOf(row);
  }

  async openForEmail(
    market: MarketContext,
    emailHmacs: readonly Uint8Array[],
  ): Promise<readonly JoinCodeRecord[]> {
    if (emailHmacs.length === 0) return [];
    const rows = await this.prisma.tx(market).agentsJoinCode.findMany({
      where: {
        marketId: market.marketId,
        closedAt: null,
        emailHmac: { in: emailHmacs.map((hmac) => Uint8Array.from(hmac)) },
      },
      orderBy: { issuedAt: 'asc' },
    });
    return rows.map(recordOf);
  }

  async add(market: MarketContext, code: JoinCodeRecord): Promise<void> {
    try {
      await this.prisma.tx(market).agentsJoinCode.create({
        data: {
          codeId: code.codeId,
          marketId: market.marketId,
          tenantId: market.tenantId,
          invitationId: code.invitationId,
          codeHmac: Uint8Array.from(code.codeHmac),
          emailHmac: Uint8Array.from(code.emailHmac),
          hmacKeyId: code.hmacKeyId,
          startingRateBps: code.startingRateBps,
          issuedBy: code.issuedBy,
          issuedAt: toDate(code.issuedAt),
          expiresAt: toDate(code.expiresAt),
          failedAttempts: code.failedAttempts,
        },
        select: { codeId: true },
      });
    } catch (error) {
      if (this.prisma.violatedConstraint(error) === OPEN_EMAIL_KEY) throw new JoinCodeOpenError();
      throw error;
    }
  }

  async close(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).agentsJoinCode.updateMany({
      where: { marketId: market.marketId, codeId, closedAt: null },
      data: { closedAt: toDate(at) },
    });
    return updated.count === 1;
  }

  async findOpenReservedFor(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<JoinCodeRecord | null> {
    const row = await this.prisma.tx(market).agentsJoinCode.findFirst({
      where: { marketId: market.marketId, reservedAccountId: accountId, closedAt: null },
    });
    return row === null ? null : recordOf(row);
  }

  async lockForInvitation(
    market: MarketContext,
    invitationId: Id<'Invitation'>,
  ): Promise<JoinCodeRecord | null> {
    const locked = await this.prisma.namedQuery(market, 'agents.lock-join-code', {
      invitationId,
    });
    if (locked.length === 0) return null;
    // Read after the lock: the row as the last committed writer left it.
    const row = await this.prisma.tx(market).agentsJoinCode.findFirst({
      where: { marketId: market.marketId, codeId: locked[0]!.codeId, invitationId },
    });
    return row === null ? null : recordOf(row);
  }

  async countWrongCode(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    seen: number,
    at: Temporal.Instant,
  ): Promise<number | null> {
    const next = seen + 1;
    // One UPDATE: the count and, at the limit, the closing (CHECK join_codes_dead_closed_check).
    const updated = await this.prisma.tx(market).agentsJoinCode.updateMany({
      where: { marketId: market.marketId, codeId, closedAt: null, failedAttempts: seen },
      data: {
        failedAttempts: next,
        ...(next >= JOIN_CODE_MAX_ATTEMPTS ? { closedAt: toDate(at) } : {}),
      },
    });
    return updated.count === 1 ? next : null;
  }

  async reserve(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
    until: Temporal.Instant,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).agentsJoinCode.updateMany({
      where: {
        marketId: market.marketId,
        codeId,
        closedAt: null,
        OR: [{ reservedUntil: null }, { reservedUntil: { lte: toDate(now) } }],
      },
      data: { reservedAccountId: accountId, reservedUntil: toDate(until) },
    });
    return updated.count === 1;
  }

  async clearReservation(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).agentsJoinCode.updateMany({
      where: {
        marketId: market.marketId,
        codeId,
        reservedAccountId: accountId,
        redeemedAt: null,
        // A closed row is final (the guard trigger); its reservation stays as a record.
        closedAt: null,
      },
      data: { reservedAccountId: null, reservedUntil: null },
    });
    return updated.count === 1;
  }

  async redeem(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).agentsJoinCode.updateMany({
      where: { marketId: market.marketId, codeId, closedAt: null, reservedAccountId: accountId },
      data: { redeemedAt: toDate(at), redeemedAccountId: accountId, closedAt: toDate(at) },
    });
    return updated.count === 1;
  }

  async revoke(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).agentsJoinCode.updateMany({
      where: { marketId: market.marketId, codeId, closedAt: null },
      data: { revokedAt: toDate(at), revokedBy: by, closedAt: toDate(at) },
    });
    return updated.count === 1;
  }
}
