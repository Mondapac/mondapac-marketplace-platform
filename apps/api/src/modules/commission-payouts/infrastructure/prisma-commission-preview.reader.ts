import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CommissionPreviewReader } from '../application/ports/market-commission.repository';
import type { CommissionedSales } from '../domain/market-commission-change';

/**
 * {@link CommissionPreviewReader} on this module's own tables. The index (market_id, recorded_at, id)
 * finds the lines of the last days; the answer has one row per seller and rate, never a line.
 */
export class PrismaCommissionPreviewReader implements CommissionPreviewReader {
  constructor(private readonly prisma: PrismaService) {}

  async salesSince(
    market: MarketContext,
    query: {
      readonly currency: string;
      readonly since: Temporal.Instant;
      readonly ownRate: readonly Id<'Seller'>[];
    },
  ): Promise<readonly CommissionedSales[]> {
    const own = new Set<string>(query.ownRate);
    const sums: CommissionedSales[] = [];
    for (const rewarded of [false, true]) {
      const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.groupBy({
        by: ['sellerId', 'standardRateBps'],
        where: {
          marketId: market.marketId,
          recordedAt: { gte: new Date(query.since.epochMilliseconds) },
          kind: 'commission',
          currency: query.currency,
          rewardAmount: rewarded ? { not: null } : null,
        },
        _count: { _all: true },
        _sum: { baseAmount: true },
      });
      for (const row of rows) {
        sums.push({
          ownRate: own.has(row.sellerId),
          standardRateBps: row.standardRateBps,
          rewarded,
          lines: row._count._all,
          base: row._sum.baseAmount ?? 0n,
        });
      }
    }
    return sums;
  }

  async ownRateSellers(market: MarketContext): Promise<readonly Id<'Seller'>[]> {
    const rows = await this.prisma.tx(market).commissionPayoutsSellerCommissionRate.findMany({
      where: { marketId: market.marketId },
      select: { sellerId: true },
    });
    return rows.map((row) => row.sellerId as Id<'Seller'>);
  }
}
