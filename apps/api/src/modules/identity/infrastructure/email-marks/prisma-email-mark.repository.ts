import { randomUUID } from 'node:crypto';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type { EmailMark, EmailMarkRepository } from '../../application/ports/email-marks';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link EmailMarkRepository} on `identity.email_marks`. Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top of `where`. The row id is random, not a
 * UUIDv7: it must not tell when an erased account's address was written. No hash is ever logged.
 */
export class PrismaEmailMarkRepository implements EmailMarkRepository {
  constructor(private readonly prisma: PrismaService) {}

  async keep(market: MarketContext, accountId: Id<'Account'>, mark: EmailMark): Promise<void> {
    await this.prisma.tx(market).identityEmailMark.create({
      data: {
        id: randomUUID(),
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId,
        keyVersion: mark.keyVersion,
        emailHmac: new Uint8Array(mark.hmac),
        expiresAt: null,
      },
    });
  }

  async ofAccount(market: MarketContext, accountId: Id<'Account'>): Promise<readonly EmailMark[]> {
    const rows = await this.prisma.tx(market).identityEmailMark.findMany({
      where: { marketId: market.marketId, accountId },
      select: { keyVersion: true, emailHmac: true },
    });
    return rows.map((row) => ({ keyVersion: row.keyVersion, hmac: row.emailHmac }));
  }

  async cutFrom(
    market: MarketContext,
    accountId: Id<'Account'>,
    versions: readonly number[],
    expiresAt: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).identityEmailMark.deleteMany({
      where: { marketId: market.marketId, accountId, keyVersion: { notIn: [...versions] } },
    });
    await this.prisma.tx(market).identityEmailMark.updateMany({
      where: { marketId: market.marketId, accountId },
      data: { accountId: null, expiresAt: toDate(expiresAt) },
    });
  }

  async anyErased(
    market: MarketContext,
    marks: readonly EmailMark[],
    now: Temporal.Instant,
  ): Promise<boolean> {
    const row = await this.prisma.tx(market).identityEmailMark.findFirst({
      where: {
        marketId: market.marketId,
        expiresAt: { gt: toDate(now) },
        OR: marks.map((mark) => ({
          keyVersion: mark.keyVersion,
          emailHmac: new Uint8Array(mark.hmac),
        })),
      },
      select: { id: true },
    });
    return row !== null;
  }

  async anyErasedUnder(
    market: MarketContext,
    versions: readonly number[],
    now: Temporal.Instant,
  ): Promise<boolean> {
    const row = await this.prisma.tx(market).identityEmailMark.findFirst({
      where: {
        marketId: market.marketId,
        keyVersion: { in: [...versions] },
        expiresAt: { gt: toDate(now) },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async purgeExpired(market: MarketContext, now: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).identityEmailMark.deleteMany({
      where: { marketId: market.marketId, expiresAt: { lte: toDate(now) } },
    });
    return count;
  }
}
