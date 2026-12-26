import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CodePromotion,
  CouponGrantFilter,
  CouponGrantWindow,
  CouponListReader,
  GeneratedCodes,
} from '../application/ports/coupon-list.reader';
import type { CouponRecord } from '../domain/coupon';
import type {
  CreatableType,
  PromotionStatus,
  SegmentKind,
  SystemPurpose,
} from '../domain/promotion';
import { COUPON_WITH_CODE, couponRecordsOf } from './prisma-coupon.repository';

type Where = Prisma.PromotionsCouponGrantWhereInput;
type Tx = ReturnType<PrismaService['tx']>;

const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** {@link CouponListReader} on the promotions schema, scoped by `marketId`. */
export class PrismaCouponListReader implements CouponListReader {
  constructor(private readonly prisma: PrismaService) {}

  async codePromotions(market: MarketContext): Promise<readonly CodePromotion[]> {
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        ownerSellerId: null,
        type: { in: ['CART_CODE', 'BATCH_CODE'] },
      },
      select: {
        id: true,
        name: true,
        code: true,
        type: true,
        status: true,
        testMode: true,
        rewardKind: true,
        rewardBps: true,
        rewardAmountMinor: true,
        currency: true,
        segmentKind: true,
        segmentGroupId: true,
        systemPurpose: true,
        maxTotalUses: true,
        budgetMinor: true,
        startsAt: true,
        endsAt: true,
        createdAt: true,
        usage: true,
      },
    });
    return rows.map(({ usage, ...row }) => ({
      record: {
        id: row.id as Id<'Promotion'>,
        name: row.name,
        code: row.code,
        type: row.type as CreatableType,
        status: row.status as PromotionStatus,
        testMode: row.testMode,
        reward:
          row.rewardKind === 'PERCENT'
            ? { kind: 'PERCENT', bps: row.rewardBps ?? 0 }
            : { kind: 'FIXED', amount: row.rewardAmountMinor ?? 0n },
        currency: row.currency,
        segmentKind: row.segmentKind as SegmentKind | null,
        segmentGroupId: row.segmentGroupId,
        systemPurpose: row.systemPurpose as SystemPurpose | null,
        maxTotalUses: row.maxTotalUses,
        budgetMinor: row.budgetMinor,
        startsAt: fromDate(row.startsAt),
        endsAt: row.endsAt === null ? null : fromDate(row.endsAt),
        createdAt: fromDate(row.createdAt),
      },
      usage: {
        usesCount: usage?.usesCount ?? 0,
        spentMinor: usage?.spentMinor ?? 0n,
        sellerShareMinor: usage?.sellerShareMinor ?? 0n,
        platformShareMinor: usage?.platformShareMinor ?? 0n,
      },
    }));
  }

  async generatedCodes(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, GeneratedCodes>> {
    if (promotionIds.length === 0) return new Map();
    // Through promotion_batch_codes_market_id_promotion_id_idx.
    const rows = await this.prisma.tx(market).promotionsBatchCode.groupBy({
      by: ['promotionId'],
      where: {
        marketId: market.marketId,
        promotionId: { in: [...promotionIds] },
        couponGrant: { is: null },
      },
      _count: { _all: true },
      _sum: { uses: true, maxUses: true },
      _min: { maxUses: true },
      _max: { maxUses: true },
    });
    return new Map(
      rows.map((row) => [
        row.promotionId as Id<'Promotion'>,
        {
          codes: row._count._all,
          uses: row._sum.uses ?? 0,
          maxUses: row._sum.maxUses ?? 0,
          minUsesPerCode: row._min.maxUses ?? 0,
          maxUsesPerCode: row._max.maxUses ?? 0,
        },
      ]),
    );
  }

  async grants(
    market: MarketContext,
    filter: CouponGrantFilter,
    window: CouponGrantWindow,
    now: Temporal.Instant,
  ): Promise<readonly CouponRecord[]> {
    const tx = this.prisma.tx(market);
    const direction = window.descending ? 'desc' : 'asc';
    // By time through promotion_coupon_grants_market_id_id_key.
    const rows = await tx.promotionsCouponGrant.findMany({
      where: whereOf(market, filter, now, await usesAllowed(tx, market, filter)),
      orderBy: [
        ...(window.sort === 'USES' ? [{ code: { uses: direction } } as const] : []),
        { id: direction },
      ],
      skip: window.offset,
      take: window.limit,
      include: COUPON_WITH_CODE,
    });
    return couponRecordsOf(tx, market, rows);
  }

  async countGrants(
    market: MarketContext,
    filter: CouponGrantFilter,
    now: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    return tx.promotionsCouponGrant.count({
      where: whereOf(market, filter, now, await usesAllowed(tx, market, filter)),
    });
  }

  async costOf(
    market: MarketContext,
    codeHashes: readonly string[],
  ): Promise<ReadonlyMap<string, bigint>> {
    if (codeHashes.length === 0) return new Map();
    const tx = this.prisma.tx(market);
    // The orders that hold a use, through promotion_code_uses_account_live_idx, then what each order
    // took: an order takes one code, so its redemption with that code is this coupon's.
    const uses = await tx.promotionsCodeUse.findMany({
      where: {
        marketId: market.marketId,
        codeHash: { in: [...codeHashes] },
        status: { in: ['RESERVED', 'CONFIRMED'] },
      },
      select: { orderId: true },
    });
    if (uses.length === 0) return new Map();
    const rows = await tx.promotionsRedemption.groupBy({
      by: ['codeHash'],
      where: {
        marketId: market.marketId,
        orderId: { in: uses.map((use) => use.orderId) },
        codeHash: { in: [...codeHashes] },
        status: { in: ['RESERVED', 'CONFIRMED'] },
      },
      _sum: { platformShareMinor: true },
    });
    return new Map(
      rows.flatMap((row) =>
        row.codeHash === null ? [] : [[row.codeHash, row._sum.platformShareMinor ?? 0n] as const],
      ),
    );
  }
}

/**
 * Every number of uses a personal coupon of the Market allows (nearly always just 1), for a search
 * by status only. A query of the guarded client cannot compare two columns, so "used up" is asked
 * once per number.
 */
async function usesAllowed(
  tx: Tx,
  market: MarketContext,
  filter: CouponGrantFilter,
): Promise<readonly number[]> {
  if (filter.status === null) return [];
  const rows = await tx.promotionsBatchCode.groupBy({
    by: ['maxUses'],
    where: { marketId: market.marketId, couponGrant: { isNot: null } },
  });
  return rows.map((row) => row.maxUses);
}

/** The filter as a query; the Market is at the top, where the persistence guard looks for it. */
function whereOf(
  market: MarketContext,
  filter: CouponGrantFilter,
  now: Temporal.Instant,
  allowed: readonly number[],
): Where {
  const and: Where[] = [];
  if (filter.promotionIds !== null) {
    and.push({ code: { is: { promotionId: { in: [...filter.promotionIds] } } } });
  }
  if (filter.couponIds !== null) and.push({ id: { in: [...filter.couponIds] } });
  if (filter.sources.length > 0) and.push({ source: { in: [...filter.sources] } });
  if (filter.testMode !== null) and.push({ testMode: filter.testMode });
  if (filter.status !== null) and.push(...statusWhere(filter, filter.status, now, allowed));
  return {
    marketId: market.marketId,
    ...(filter.customerAccountId === null ? {} : { customerAccountId: filter.customerAccountId }),
    ...(and.length === 0 ? {} : { AND: and }),
  };
}

/** One status as the domain works it out (`couponStateOf`, then the promotion's own). */
function statusWhere(
  filter: CouponGrantFilter,
  status: NonNullable<CouponGrantFilter['status']>,
  now: Temporal.Instant,
  allowed: readonly number[],
): Where[] {
  const at = new Date(now.epochMilliseconds);
  const usesLeft: Where = {
    code: { is: { OR: allowed.map((maxUses) => ({ maxUses, uses: { lt: maxUses } })) } },
  };
  const noneLeft: Where = {
    code: { is: { OR: allowed.map((maxUses) => ({ maxUses, uses: { gte: maxUses } })) } },
  };
  const ofPromotionsThatAre = (one: typeof status): Where => ({
    code: {
      is: {
        promotionId: {
          in: [...filter.promotionStatus].flatMap(([id, its]) => (its === one ? [id] : [])),
        },
      },
    },
  });
  const isOpen: Where[] = [
    usesLeft,
    { cancelledAt: null },
    { OR: [{ endsAt: null }, { endsAt: { gt: at } }] },
  ];
  switch (status) {
    case 'USED_UP':
      return [
        {
          OR: [noneLeft, { AND: [...isOpen, ofPromotionsThatAre('USED_UP')] }],
        },
      ];
    case 'CANCELLED':
      return [usesLeft, { cancelledAt: { not: null } }];
    case 'EXPIRED':
      return [
        usesLeft,
        { cancelledAt: null },
        { OR: [{ endsAt: { lte: at } }, ofPromotionsThatAre('EXPIRED')] },
      ];
    default:
      return [...isOpen, ofPromotionsThatAre(status)];
  }
}
