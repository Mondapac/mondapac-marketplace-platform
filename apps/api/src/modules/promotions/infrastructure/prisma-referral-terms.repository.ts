import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ReferralTermsRepository } from '../application/ports/referral-terms.repository';
import type { ReferralReward, ReferralTermsRecord } from '../domain/referral-terms';

type Row = NonNullable<
  Awaited<ReturnType<ReturnType<PrismaService['tx']>['promotionsReferralTerms']['findFirst']>>
>;

const rewardOf = (
  creditMinor: bigint | null,
  promotionId: string | null,
  amountMinor: bigint | null,
  days: number | null,
  points: number | null,
  pointsWorthMinor: bigint | null,
): ReferralReward => ({
  creditMinor,
  coupon:
    promotionId === null || amountMinor === null
      ? null
      : { promotionId: promotionId as Id<'Promotion'>, amountMinor, days },
  points:
    points === null || pointsWorthMinor === null
      ? null
      : { count: points, worthMinor: pointsWorthMinor },
});

const toRecord = (row: Row): ReferralTermsRecord => ({
  id: row.id as Id<'ReferralTerms'>,
  version: row.version,
  promotionId: row.promotionId as Id<'Promotion'>,
  enabled: row.enabled,
  testMode: row.testMode,
  currency: row.currency,
  minFirstOrderMinor: row.minFirstOrderMinor,
  qualifyWithinDays: row.qualifyWithinDays,
  maxRewardedPerReferrer: row.maxRewardedPerReferrer,
  monthlyBudgetMinor: row.monthlyBudgetMinor,
  referrer: rewardOf(
    row.referrerCreditMinor,
    row.referrerCouponPromotionId,
    row.referrerCouponAmountMinor,
    row.referrerCouponDays,
    row.referrerPoints,
    row.referrerPointsWorthMinor,
  ),
  referee: rewardOf(
    row.refereeCreditMinor,
    row.refereeCouponPromotionId,
    row.refereeCouponAmountMinor,
    row.refereeCouponDays,
    row.refereePoints,
    row.refereePointsWorthMinor,
  ),
  publishedAt: Temporal.Instant.fromEpochMilliseconds(row.publishedAt.getTime()),
  publishedBy: row.publishedByAccountId as Id<'Account'>,
});

/** {@link ReferralTermsRepository} on `promotions.referral_terms`. */
export class PrismaReferralTermsRepository implements ReferralTermsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext): Promise<ReferralTermsRecord | null> {
    return (await this.list(market, null, 1))[0] ?? null;
  }

  async findMany(
    market: MarketContext,
    ids: readonly Id<'ReferralTerms'>[],
  ): Promise<readonly ReferralTermsRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).promotionsReferralTerms.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toRecord);
  }

  async list(
    market: MarketContext,
    before: number | null,
    limit: number,
  ): Promise<readonly ReferralTermsRecord[]> {
    const rows = await this.prisma.tx(market).promotionsReferralTerms.findMany({
      where: {
        marketId: market.marketId,
        ...(before === null ? {} : { version: { lt: before } }),
      },
      orderBy: { version: 'desc' },
      take: limit,
    });
    return rows.map(toRecord);
  }

  async insert(
    market: MarketContext,
    record: ReferralTermsRecord,
  ): Promise<'inserted' | 'duplicate'> {
    const { referrer, referee } = record;
    const created = await this.prisma.tx(market).promotionsReferralTerms.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: record.version,
          promotionId: record.promotionId,
          enabled: record.enabled,
          testMode: record.testMode,
          currency: record.currency,
          minFirstOrderMinor: record.minFirstOrderMinor,
          qualifyWithinDays: record.qualifyWithinDays,
          maxRewardedPerReferrer: record.maxRewardedPerReferrer,
          monthlyBudgetMinor: record.monthlyBudgetMinor,
          referrerCreditMinor: referrer.creditMinor,
          referrerCouponPromotionId: referrer.coupon?.promotionId ?? null,
          referrerCouponAmountMinor: referrer.coupon?.amountMinor ?? null,
          referrerCouponDays: referrer.coupon?.days ?? null,
          referrerPoints: referrer.points?.count ?? null,
          referrerPointsWorthMinor: referrer.points?.worthMinor ?? null,
          refereeCreditMinor: referee.creditMinor,
          refereeCouponPromotionId: referee.coupon?.promotionId ?? null,
          refereeCouponAmountMinor: referee.coupon?.amountMinor ?? null,
          refereeCouponDays: referee.coupon?.days ?? null,
          refereePoints: referee.points?.count ?? null,
          refereePointsWorthMinor: referee.points?.worthMinor ?? null,
          publishedAt: new Date(record.publishedAt.epochMilliseconds),
          publishedByAccountId: record.publishedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'inserted' : 'duplicate';
  }
}
