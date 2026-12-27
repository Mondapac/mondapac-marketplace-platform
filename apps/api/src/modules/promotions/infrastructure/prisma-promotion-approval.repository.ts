import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PromotionApprovalRepository } from '../application/ports/promotion-approval.repository';
import type { PromotionApprovalRecord, PromotionApprovalStatus } from '../domain/person-worth';
import { lockCouponLimits, makerLock } from './coupon-limit-locks';

type Row = Prisma.PromotionsApprovalGetPayload<Record<string, never>>;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const toRecord = (row: Row): PromotionApprovalRecord => ({
  id: row.id as Id<'PromotionApproval'>,
  promotionId: row.promotionId as Id<'Promotion'>,
  worthMinor: row.worthMinor,
  limitMinor: row.limitMinor,
  togetherMinor: row.togetherMinor,
  togetherLimitMinor: row.togetherLimitMinor,
  raisedBudgetMinor: row.raisedBudgetMinor,
  currency: row.currency,
  status: row.status as PromotionApprovalStatus,
  requestedBy: row.requestedByAccountId as Id<'Account'>,
  requestedAt: toInstant(row.requestedAt),
  decidedBy: row.decidedByAccountId as Id<'Account'> | null,
  decidedAt: row.decidedAt === null ? null : toInstant(row.decidedAt),
});

/** {@link PromotionApprovalRepository} on `promotions.promotion_approvals`, scoped by `marketId`. */
export class PrismaPromotionApprovalRepository implements PromotionApprovalRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockMaker(
    market: MarketContext,
    madeBy: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    await lockCouponLimits(this.prisma.tx(market), market, now, [makerLock(madeBy)]);
  }

  async replaceOpen(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    now: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).promotionsApproval.updateMany({
      where: { marketId: market.marketId, promotionId, status: 'PENDING' },
      data: { status: 'REPLACED', decidedAt: toDate(now) },
    });
  }

  async insert(market: MarketContext, entry: PromotionApprovalRecord): Promise<void> {
    await this.prisma.tx(market).promotionsApproval.createMany({
      data: [
        {
          id: entry.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          promotionId: entry.promotionId,
          worthMinor: entry.worthMinor,
          limitMinor: entry.limitMinor,
          togetherMinor: entry.togetherMinor,
          togetherLimitMinor: entry.togetherLimitMinor,
          raisedBudgetMinor: entry.raisedBudgetMinor,
          currency: entry.currency,
          status: entry.status,
          requestedByAccountId: entry.requestedBy,
          requestedAt: toDate(entry.requestedAt),
        },
      ],
    });
  }

  async find(
    market: MarketContext,
    id: Id<'PromotionApproval'>,
  ): Promise<PromotionApprovalRecord | null> {
    const row = await this.prisma
      .tx(market)
      .promotionsApproval.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : toRecord(row);
  }

  async openOf(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
  ): Promise<PromotionApprovalRecord | null> {
    const row = await this.prisma.tx(market).promotionsApproval.findFirst({
      where: { marketId: market.marketId, promotionId, status: 'PENDING' },
    });
    return row === null ? null : toRecord(row);
  }

  async requestersSinceApproval(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
  ): Promise<readonly Id<'Account'>[]> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, promotionId };
    const approved = await tx.promotionsApproval.findFirst({
      where: { ...where, status: 'APPROVED' },
      orderBy: { requestedAt: 'desc' },
      select: { requestedAt: true },
    });
    const rows = await tx.promotionsApproval.findMany({
      where: {
        ...where,
        ...(approved === null ? {} : { requestedAt: { gt: approved.requestedAt } }),
      },
      distinct: ['requestedByAccountId'],
      select: { requestedByAccountId: true },
    });
    return rows.map((row) => row.requestedByAccountId as Id<'Account'>);
  }

  async decide(
    market: MarketContext,
    id: Id<'PromotionApproval'>,
    status: 'APPROVED' | 'DECLINED',
    by: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    const decided = await this.prisma.tx(market).promotionsApproval.updateMany({
      where: { marketId: market.marketId, id, status: 'PENDING' },
      data: { status, decidedByAccountId: by, decidedAt: toDate(now) },
    });
    // The caller holds the promotion's lock and saw it waiting: anything else is a fault.
    if (decided.count !== 1) throw new Error('promotions.promotion_approvals: entry not waiting');
  }
}
