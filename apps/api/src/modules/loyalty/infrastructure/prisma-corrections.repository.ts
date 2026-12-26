import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CorrectionsRepository,
  LiabilityAlert,
} from '../application/ports/corrections.repository';
import type { CorrectionReason, PointCorrection } from '../domain/corrections';
import { dayColumn, dayOf } from './day-column';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

export const correctionOf = (
  row: Prisma.LoyaltyPointCorrectionGetPayload<object>,
): PointCorrection => ({
  id: row.id as PointCorrection['id'],
  accountId: row.accountId as Id<'Account'>,
  points: row.points,
  reason: row.reason as CorrectionReason,
  note: row.note,
  requestKey: row.requestKey,
  month: dayOf(row.month),
  by: row.byAccountId as Id<'Account'>,
  systemRequestId: row.systemRequestId as Id<'SystemRequest'> | null,
  createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
});

/** {@link CorrectionsRepository} on the `loyalty` tables, scoped by `marketId` in every `where`. */
export class PrismaCorrectionsRepository implements CorrectionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByKey(market: MarketContext, accountId: Id<'Account'>, requestKey: string) {
    const row = await this.prisma.tx(market).loyaltyPointCorrection.findFirst({
      where: { marketId: market.marketId, accountId, requestKey },
    });
    return row && correctionOf(row);
  }

  async usedForBuyer(market: MarketContext, accountId: Id<'Account'>, month: string) {
    // At most one a point of the limit: few rows.
    const rows = await this.prisma.tx(market).loyaltyPointCorrection.findMany({
      where: {
        marketId: market.marketId,
        accountId,
        month: dayColumn(month),
        systemRequestId: null,
      },
      select: { points: true },
    });
    return rows.reduce((total, { points }) => total + Math.abs(points), 0);
  }

  async usedByAdmin(market: MarketContext, adminAccountId: Id<'Account'>, month: string) {
    const row = await this.prisma.tx(market).loyaltyCorrectionMonth.findFirst({
      where: { marketId: market.marketId, adminAccountId, month: dayColumn(month) },
    });
    return Number(row?.points ?? 0n);
  }

  async takeFromMonth(
    market: MarketContext,
    adminAccountId: Id<'Account'>,
    month: string,
    points: number,
    limit: number,
  ) {
    if (points > limit) return false;
    const { marketId, tenantId } = market;
    const tx = this.prisma.tx(market);
    const key = { marketId, adminAccountId, month: dayColumn(month) };
    await tx.loyaltyCorrectionMonth.createMany({
      data: [{ ...key, tenantId, points: 0n }],
      skipDuplicates: true,
    });
    const taken = await tx.loyaltyCorrectionMonth.updateMany({
      where: { ...key, points: { lte: BigInt(limit - points) } },
      data: { points: { increment: BigInt(points) } },
    });
    return taken.count === 1;
  }

  async add(market: MarketContext, correction: PointCorrection) {
    await this.prisma.tx(market).loyaltyPointCorrection.createMany({
      data: [
        {
          id: correction.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: correction.accountId,
          points: correction.points,
          reason: correction.reason,
          note: correction.note,
          requestKey: correction.requestKey,
          month: dayColumn(correction.month),
          byAccountId: correction.by,
          systemRequestId: correction.systemRequestId,
          createdAt: toDate(correction.createdAt),
        },
      ],
    });
  }

  async forgetNotes(market: MarketContext, accountId: Id<'Account'>) {
    await this.prisma.tx(market).loyaltyPointCorrection.updateMany({
      where: { marketId: market.marketId, accountId, note: { not: null } },
      data: { note: null },
    });
  }

  async alert(market: MarketContext): Promise<LiabilityAlert> {
    const row = await this.prisma.tx(market).loyaltyLiabilityAlert.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    return row === null
      ? { version: 0, currency: null, levelMinor: null }
      : { version: row.version, currency: row.currency, levelMinor: row.levelMinor };
  }

  async setAlert(
    market: MarketContext,
    { version, currency, levelMinor }: LiabilityAlert & { readonly currency: string },
    by: Id<'Account'>,
    at: Temporal.Instant,
  ) {
    const inserted = await this.prisma.tx(market).loyaltyLiabilityAlert.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version,
          currency,
          levelMinor,
          setAt: toDate(at),
          setByAccountId: by,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }
}
