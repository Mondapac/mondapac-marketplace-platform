import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ApologyDecision, ApologyRepository } from '../application/ports/apology.repository';
import {
  COUNTED_APOLOGY_STATUSES,
  type ApologyDeclineReason,
  type ApologyLimit,
  type ApologyReason,
  type ApologyRecord,
  type ApologyStatus,
} from '../domain/apology';

type Row = Prisma.PromotionsApologyGetPayload<Record<string, never>>;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

const toRecord = (row: Row): ApologyRecord => ({
  id: row.id as Id<'CouponApology'>,
  promotionId: row.promotionId as Id<'Promotion'>,
  customerAccountId: row.customerAccountId as Id<'Account'>,
  orderId: row.orderId as Id<'Order'>,
  amountMinor: row.amountMinor,
  currency: row.currency,
  reason: row.reason as ApologyReason,
  note: row.note,
  endsAt: toInstant(row.endsAt),
  issueKey: row.issueKey,
  localMonth: row.localMonth,
  status: row.status as ApologyStatus,
  overLimit: row.overLimit as ApologyLimit | null,
  requestedBy: row.requestedByAccountId as Id<'Account'>,
  requestedAt: toInstant(row.requestedAt)!,
  decidedBy: row.decidedByAccountId as Id<'Account'> | null,
  decidedAt: toInstant(row.decidedAt),
  declineReason: row.declineReason as ApologyDeclineReason | null,
  couponId: row.couponId as Id<'Coupon'> | null,
});

/** What counts towards a limit: given, waiting or approved, but not a coupon cancelled unused. */
const COUNTED = {
  status: { in: [...COUNTED_APOLOGY_STATUSES] },
  NOT: { coupon: { is: { cancelledAt: { not: null }, code: { is: { uses: 0 } } } } },
} satisfies Prisma.PromotionsApologyWhereInput;

/** {@link ApologyRepository} on `promotions.promotion_apologies`, scoped by `marketId`. */
export class PrismaApologyRepository implements ApologyRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockLimits(
    market: MarketContext,
    scope: {
      readonly requestedBy: Id<'Account'>;
      readonly localMonth: string;
      readonly orderId: Id<'Order'>;
    },
    now: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const lockedAt = toDate(now);
    // The month before the order, always: two units can then never wait for each other.
    for (const lockKey of [
      `month:${scope.requestedBy}:${scope.localMonth}`,
      `order:${scope.orderId}`,
    ]) {
      // Made once (ON CONFLICT DO NOTHING), then locked: two first apologies queue on the row.
      await tx.promotionsApologyLock.createMany({
        data: [{ marketId: market.marketId, tenantId: market.tenantId, lockKey, lockedAt }],
        skipDuplicates: true,
      });
      await tx.promotionsApologyLock.updateMany({
        where: { marketId: market.marketId, lockKey },
        data: { lockedAt },
      });
    }
  }

  async usedOnOrder(market: MarketContext, orderId: Id<'Order'>): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsApology.aggregate({
      where: { marketId: market.marketId, orderId, ...COUNTED },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }

  async usedInMonth(
    market: MarketContext,
    requestedBy: Id<'Account'>,
    localMonth: string,
  ): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsApology.aggregate({
      where: {
        marketId: market.marketId,
        requestedByAccountId: requestedBy,
        localMonth,
        ...COUNTED,
      },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }

  async findByIssueKey(market: MarketContext, issueKey: string): Promise<ApologyRecord | null> {
    const row = await this.prisma.tx(market).promotionsApology.findFirst({
      where: { marketId: market.marketId, issueKey },
    });
    return row === null ? null : toRecord(row);
  }

  async insert(market: MarketContext, apology: ApologyRecord): Promise<'inserted' | 'duplicate'> {
    // ON CONFLICT DO NOTHING: a taken issue key does not abort the unit; the caller rolls it back.
    const created = await this.prisma.tx(market).promotionsApology.createMany({
      data: [
        {
          id: apology.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          promotionId: apology.promotionId,
          customerAccountId: apology.customerAccountId,
          orderId: apology.orderId,
          amountMinor: apology.amountMinor,
          currency: apology.currency,
          reason: apology.reason,
          note: apology.note,
          endsAt: apology.endsAt === null ? null : toDate(apology.endsAt),
          issueKey: apology.issueKey,
          localMonth: apology.localMonth,
          status: apology.status,
          overLimit: apology.overLimit,
          requestedByAccountId: apology.requestedBy,
          requestedAt: toDate(apology.requestedAt),
          couponId: apology.couponId,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 0 ? 'duplicate' : 'inserted';
  }

  async find(market: MarketContext, id: Id<'CouponApology'>): Promise<ApologyRecord | null> {
    const row = await this.prisma.tx(market).promotionsApology.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toRecord(row);
  }

  async findForUpdate(
    market: MarketContext,
    id: Id<'CouponApology'>,
  ): Promise<ApologyRecord | null> {
    // The client sends no raw SQL: an update that changes nothing takes the row lock. Only a waiting
    // one is locked, since the others never change again; the read after it sees what the lock holds.
    await this.prisma.tx(market).promotionsApology.updateMany({
      where: { marketId: market.marketId, id, status: 'PENDING' },
      data: { status: 'PENDING' },
    });
    return this.find(market, id);
  }

  async decide(
    market: MarketContext,
    id: Id<'CouponApology'>,
    decision: ApologyDecision,
  ): Promise<void> {
    const done = await this.prisma.tx(market).promotionsApology.updateMany({
      where: { marketId: market.marketId, id, status: 'PENDING' },
      data: {
        status: decision.status,
        decidedByAccountId: decision.decidedBy,
        decidedAt: toDate(decision.decidedAt),
        declineReason: decision.declineReason,
        couponId: decision.couponId,
      },
    });
    if (done.count !== 1) throw new Error('promotions.apology: a locked waiting apology changed');
  }

  async listPending(market: MarketContext, limit: number) {
    const tx = this.prisma.tx(market);
    // Through promotion_apologies_pending_idx.
    const where = { marketId: market.marketId, status: 'PENDING' };
    const total = await tx.promotionsApology.count({ where });
    const rows = await tx.promotionsApology.findMany({
      where,
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return { items: rows.map(toRecord), total };
  }

  async ofCoupons(
    market: MarketContext,
    couponIds: readonly Id<'Coupon'>[],
  ): Promise<ReadonlyMap<Id<'Coupon'>, ApologyRecord>> {
    if (couponIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).promotionsApology.findMany({
      where: { marketId: market.marketId, couponId: { in: [...couponIds] } },
    });
    return new Map(rows.map((row) => [row.couponId as Id<'Coupon'>, toRecord(row)]));
  }

  async forgetCustomer(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, customerAccountId };
    await tx.promotionsApology.updateMany({
      where: { ...scope, status: 'PENDING' },
      data: { status: 'CLOSED', decidedAt: toDate(now), note: null },
    });
    await tx.promotionsApology.updateMany({
      where: { ...scope, note: { not: null } },
      data: { note: null },
    });
  }
}
