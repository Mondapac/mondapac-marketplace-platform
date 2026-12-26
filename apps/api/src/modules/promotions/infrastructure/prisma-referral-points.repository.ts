import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReferralPointsRecord,
  ReferralPointsRepository,
} from '../application/ports/referral-points.repository';
import type { ReferralSide } from '../domain/referral-terms';

const SIDE: Readonly<Record<ReferralSide, string>> = { referrer: 'REFERRER', referee: 'REFEREE' };

/** {@link ReferralPointsRepository} on `promotions.referral_points`. */
export class PrismaReferralPointsRepository implements ReferralPointsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, record: ReferralPointsRecord) {
    const created = await this.prisma.tx(market).promotionsReferralPoints.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          referralId: record.referralId,
          side: SIDE[record.side],
          accountId: record.accountId,
          points: record.points,
          createdAt: new Date(record.createdAt.epochMilliseconds),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? ('inserted' as const) : ('duplicate' as const);
  }

  async pointsOf(market: MarketContext, referralId: Id<'Referral'>, side: ReferralSide) {
    const row = await this.prisma.tx(market).promotionsReferralPoints.findUnique({
      where: {
        marketId_referralId_side: { marketId: market.marketId, referralId, side: SIDE[side] },
      },
      select: { points: true },
    });
    return row?.points ?? null;
  }

  async earnedByReferrer(market: MarketContext, accountId: Id<'Account'>) {
    const { _sum: sum } = await this.prisma.tx(market).promotionsReferralPoints.aggregate({
      where: { marketId: market.marketId, accountId, side: SIDE.referrer },
      _sum: { points: true },
    });
    return sum.points ?? 0;
  }
}
