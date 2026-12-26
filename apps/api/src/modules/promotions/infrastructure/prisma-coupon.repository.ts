import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CouponRepository } from '../application/ports/coupon.repository';
import type { CouponCancelReason, CouponRecord, CouponSource } from '../domain/coupon';
import { REFERRER_COUPON_KEY_END } from '../domain/referral-terms';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** With the code row, which holds the uses. */
export const COUPON_WITH_CODE = { code: true } satisfies Prisma.PromotionsCouponGrantInclude;
type Row = Prisma.PromotionsCouponGrantGetPayload<{ include: typeof COUPON_WITH_CODE }>;
type Tx = ReturnType<PrismaService['tx']>;

const toRecord = (row: Row, confirmedUses: number): CouponRecord => ({
  id: row.id as Id<'Coupon'>,
  codeHash: row.codeHash,
  promotionId: row.code.promotionId as Id<'Promotion'>,
  customerAccountId: row.customerAccountId as Id<'Account'>,
  source: row.source as CouponSource,
  sourceRef: row.sourceRef,
  issueKey: row.issueKey,
  amountMinor: row.amountMinor,
  capMinor: row.capMinor,
  minSpendMinor: row.minSpendMinor,
  freeDelivery: row.freeDelivery,
  testMode: row.testMode,
  endsAt: toInstant(row.endsAt),
  grantedAt: toInstant(row.grantedAt)!,
  grantedByAccountId: row.grantedByAccountId as Id<'Account'> | null,
  cancelledAt: toInstant(row.cancelledAt),
  cancelledByAccountId: row.cancelledByAccountId as Id<'Account'> | null,
  cancelReason: row.cancelReason as CouponCancelReason | null,
  maxUses: row.code.maxUses,
  uses: row.code.uses,
  confirmedUses,
});

/**
 * The rows with their uses in a paid order. Counted for these codes only: Prisma's own `_count` of a
 * filtered relation groups the whole table first, and a cart with a coupon reads this too.
 */
export async function couponRecordsOf(
  tx: Tx,
  market: MarketContext,
  rows: readonly Row[],
): Promise<CouponRecord[]> {
  const used = rows.filter((row) => row.code.uses > 0).map((row) => row.codeHash);
  const groups =
    used.length === 0
      ? []
      : await tx.promotionsCodeUse.groupBy({
          by: ['codeHash'],
          where: { marketId: market.marketId, codeHash: { in: used }, status: 'CONFIRMED' },
          _count: { _all: true },
        });
  const confirmed = new Map(groups.map((group) => [group.codeHash, group._count._all]));
  return rows.map((row) => toRecord(row, confirmed.get(row.codeHash) ?? 0));
}

/** {@link CouponRepository} on `promotions.promotion_coupon_grants`, scoped by `marketId`. */
export class PrismaCouponRepository implements CouponRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, id: Id<'Coupon'>): Promise<CouponRecord | null> {
    const row = await this.prisma.tx(market).promotionsCouponGrant.findFirst({
      where: { marketId: market.marketId, id },
      include: COUPON_WITH_CODE,
    });
    return row === null ? null : (await couponRecordsOf(this.prisma.tx(market), market, [row]))[0]!;
  }

  async findForUpdate(market: MarketContext, id: Id<'Coupon'>): Promise<CouponRecord | null> {
    // The client sends no raw SQL: an update that adds zero takes the row lock and changes nothing.
    await this.prisma.tx(market).promotionsBatchCode.updateMany({
      where: { marketId: market.marketId, couponGrant: { is: { id } } },
      data: { uses: { increment: 0 } },
    });
    return this.find(market, id);
  }

  async findByIssueKey(
    market: MarketContext,
    source: CouponSource,
    issueKey: string,
  ): Promise<CouponRecord | null> {
    const row = await this.prisma.tx(market).promotionsCouponGrant.findFirst({
      where: { marketId: market.marketId, source, issueKey },
      include: COUPON_WITH_CODE,
    });
    return row === null ? null : (await couponRecordsOf(this.prisma.tx(market), market, [row]))[0]!;
  }

  async referrerCouponTotal(
    market: MarketContext,
    referrerAccountId: Id<'Account'>,
  ): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsCouponGrant.aggregate({
      where: {
        marketId: market.marketId,
        customerAccountId: referrerAccountId,
        source: 'INVITE',
        issueKey: { endsWith: REFERRER_COUPON_KEY_END },
        testMode: false,
        cancelledAt: null,
      },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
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
          capMinor: coupon.capMinor,
          minSpendMinor: coupon.minSpendMinor ?? null,
          freeDelivery: coupon.freeDelivery ?? false,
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
      include: COUPON_WITH_CODE,
    });
    return couponRecordsOf(this.prisma.tx(market), market, rows);
  }

  async ownersOfEnding(
    ...[market, ending, after, limit]: Parameters<CouponRepository['ownersOfEnding']>
  ): Promise<readonly Id<'Account'>[]> {
    const { from, to, promotionIds } = ending;
    // Two reads, each through its own index: the coupons' own ends
    // (promotion_coupon_grants_open_ends_at_idx) and the coupons of the promotions that end.
    const page = async (where: Prisma.PromotionsCouponGrantWhereInput) => {
      const rows = await this.prisma.tx(market).promotionsCouponGrant.groupBy({
        by: ['customerAccountId'],
        where: {
          marketId: market.marketId,
          cancelledAt: null,
          testMode: false,
          ...(after === null ? {} : { customerAccountId: { gt: after } }),
          ...where,
        },
        orderBy: { customerAccountId: 'asc' },
        take: limit,
      });
      return rows.map((row) => row.customerAccountId as Id<'Account'>);
    };
    const own = await page({ endsAt: { gte: toDate(from), lt: toDate(to) } });
    const whole =
      promotionIds.length === 0
        ? []
        : await page({ code: { is: { promotionId: { in: [...promotionIds] } } } });
    return [...new Set([...own, ...whole])].sort().slice(0, limit);
  }
}
