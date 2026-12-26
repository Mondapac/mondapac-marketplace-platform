import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PointsCreditReader } from '../application/ports/admin-credit-report.reader';
import { POINTS_CREDIT_REASON } from '../contracts/wallet-reporting.facade';

/**
 * {@link PointsCreditReader} on the lots: a grant makes exactly one, with the amount it gave. No index
 * has their time (FE-20261226-wallet-points-credit-index).
 */
export class PrismaPointsCreditReader implements PointsCreditReader {
  constructor(private readonly prisma: PrismaService) {}

  async given(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    currency: string,
  ) {
    const { _count, _sum } = await this.prisma.tx(market).walletLot.aggregate({
      where: {
        marketId: market.marketId,
        source: 'promo',
        currency,
        createdAt: {
          gte: new Date(window.from.epochMilliseconds),
          lt: new Date(window.to.epochMilliseconds),
        },
        journal: { kind: 'grant-promo', reasonCode: POINTS_CREDIT_REASON },
      },
      _count: { _all: true },
      _sum: { originalMinor: true },
    });
    return { count: _count._all, amount: _sum.originalMinor ?? 0n };
  }
}
