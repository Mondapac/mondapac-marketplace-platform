import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ApprovedSellersPageReader } from '../application/ports/approved-sellers.reader';
import type { ApprovedSellersPage } from '../contracts/approved-sellers.contract';

/** {@link ApprovedSellersPageReader} on `sellers.seller_files`: a file with an approved revision. */
export class PrismaApprovedSellersReader implements ApprovedSellersPageReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    { after, limit }: ApprovedSellersPage,
  ): Promise<readonly Id<'Seller'>[]> {
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        approvedRevisionId: { not: null },
        ...(after === null ? {} : { sellerId: { gt: after } }),
      },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { sellerId: true },
    });
    return rows.map((row) => row.sellerId as Id<'Seller'>);
  }
}
