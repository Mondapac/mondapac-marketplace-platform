import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CouponRepository } from '../application/ports/coupon.repository';
import type { CouponCancelReason, CouponRecord, CouponSource } from '../domain/coupon';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** The code row, which holds the uses, and how many of them are in a paid order. */
const WITH_CODE = {
  code: { include: { _count: { select: { codeUses: { where: { status: 'CONFIRMED' } } } } } },
} satisfies Prisma.PromotionsCouponGrantInclude;
type Row = Prisma.PromotionsCouponGrantGetPayload<{ include: typeof WITH_CODE }>;

const toRecord = (row: Row): CouponRecord => ({
  id: row.id as Id<'Coupon'>,
  codeHash: row.codeHash,
  promotionId: row.code.promotionId as Id<'Promotion'>,
  customerAccountId: row.customerAccountId as Id<'Account'>,
  source: row.source as CouponSource,
  sourceRef: row.sourceRef,
  issueKey: row.issueKey,
  amountMinor: row.amountMinor,
  testMode: row.testMode,
  endsAt: toInstant(row.endsAt),
  grantedAt: toInstant(row.grantedAt)!,
  grantedByAccountId: row.grantedByAccountId as Id<'Account'> | null,
  cancelledAt: toInstant(row.cancelledAt),
  cancelledByAccountId: row.cancelledByAccountId as Id<'Account'> | null,
  cancelReason: row.cancelReason as CouponCancelReason | null,
  maxUses: row.code.maxUses,
  uses: row.code.uses,
  confirmedUses: row.code._count.codeUses,
});

/** {@link CouponRepository} on `promotions.promotion_coupon_grants`, scoped by `marketId`. */
export class PrismaCouponRepository implements CouponRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, id: Id<'Coupon'>): Promise<CouponRecord | null> {
    const row = await this.prisma.tx(market).promotionsCouponGrant.findFirst({
      where: { marketId: market.marketId, id },
      include: WITH_CODE,
    });
    return row === null ? null : toRecord(row);
  }

  async findByIssueKey(
    market: MarketContext,
    source: CouponSource,
    issueKey: string,
  ): Promise<CouponRecord | null> {
    const row = await this.prisma.tx(market).promotionsCouponGrant.findFirst({
      where: { marketId: market.marketId, source, issueKey },
      include: WITH_CODE,
    });
    return row === null ? null : toRecord(row);
  }

  async insert(market: MarketContext, coupon: CouponRecord): Promise<'inserted' | 'duplicate'> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.promotionsBatchCode.create({
      data: {
        ...scope,
        codeHash: coupon.codeHash,
        promotionId: coupon.promotionId,
        batchId: coupon.id,
        createdAt: toDate(coupon.grantedAt),
        maxUses: coupon.maxUses,
        maxUsesPerAccount: coupon.maxUses,
      },
    });
    // ON CONFLICT DO NOTHING: a taken issue key does not abort the unit; the caller rolls it back.
    const created = await tx.promotionsCouponGrant.createMany({
      data: [
        {
          ...scope,
          id: coupon.id,
          codeHash: coupon.codeHash,
          customerAccountId: coupon.customerAccountId,
          source: coupon.source,
          sourceRef: coupon.sourceRef,
          issueKey: coupon.issueKey,
          amountMinor: coupon.amountMinor,
          testMode: coupon.testMode,
          endsAt: coupon.endsAt === null ? null : toDate(coupon.endsAt),
          grantedAt: toDate(coupon.grantedAt),
          grantedByAccountId: coupon.grantedByAccountId,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 0 ? 'duplicate' : 'inserted';
  }

  async cancel(
    market: MarketContext,
    id: Id<'Coupon'>,
    by: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const done = await this.prisma.tx(market).promotionsCouponGrant.updateMany({
      where: { marketId: market.marketId, id, cancelledAt: null },
      data: { cancelledAt: toDate(at), cancelledByAccountId: by, cancelReason: 'ADMIN' },
    });
    return done.count === 1;
  }

  async cancelAllOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    reason: Extract<CouponCancelReason, 'ACCOUNT_DELETED'>,
    at: Temporal.Instant,
  ): Promise<number> {
    const done = await this.prisma.tx(market).promotionsCouponGrant.updateMany({
      where: { marketId: market.marketId, customerAccountId, cancelledAt: null },
      data: { cancelledAt: toDate(at), cancelReason: reason },
    });
    return done.count;
  }

  async listOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
    after: Id<'Coupon'> | null,
  ): Promise<readonly CouponRecord[]> {
    // Through promotion_coupon_grants_market_id_customer_account_id_id_idx.
    const rows = await this.prisma.tx(market).promotionsCouponGrant.findMany({
      where: {
        marketId: market.marketId,
        customerAccountId,
        ...(after === null ? {} : { id: { lt: after } }),
      },
      orderBy: { id: 'desc' },
      take: limit,
      include: WITH_CODE,
    });
    return rows.map(toRecord);
  }
}
